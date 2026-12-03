/**
 * What the assistant can do. Every tool reads or changes data through the
 * app's own API with the signed-in user's token (see loopback.ts), so the same
 * permission checks apply as on the pages. Tools that change data only
 * *propose* the change: it runs after the user confirms it in the chat.
 */
import type { UserRole, Student, CourseOffering } from '../../src/types/index.js';
import type { AssistantTool, ToolContext, ProposedChange, UiAction, Lang } from './types.js';
import { ToolError } from './types.js';
import { bestMatches, plainName, normalizeArabic } from './arabic.js';
import { pagesFor, pageById } from './pages.js';
import { pickSections } from '../services/registrationCenterService.js';

const STAFF_VIEW: UserRole[] = ['ACADEMIC_ADVISOR', 'ADMIN', 'DEPARTMENT_HEAD', 'PROCESS_OFFICER'];
const ADVISING: UserRole[] = ['ACADEMIC_ADVISOR', 'ADMIN'];
const TEACHING: UserRole[] = ['INSTRUCTOR', 'TEACHING_ASSISTANT', 'ADMIN'];
const MESSAGING: UserRole[] = ['ACADEMIC_ADVISOR', 'ADMIN', 'DEPARTMENT_HEAD'];

const L = (lang: Lang, ar: string, en: string) => (lang === 'ar' ? ar : en);
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

const RISK_AR: Record<string, string> = { CRITICAL: 'حرج', HIGH: 'مرتفع', MEDIUM: 'متوسط', LOW: 'منخفض' };
const STAGE_AR: Record<string, string> = {
  NOT_STARTED: 'لم يبدأ التسجيل',
  DRAFT: 'مسودة لم تُرسل',
  PENDING: 'بانتظار اعتماد المرشد',
  CHANGES_REQUESTED: 'أُعيد للتعديل',
  REGISTERED: 'مسجّل',
};

// ---------------------------------------------------------------------------
// shared data (memoised per request)

const memo = <T>(ctx: ToolContext, key: string, load: () => Promise<T>): Promise<T> => {
  if (!ctx.memo.has(key)) ctx.memo.set(key, load());
  return ctx.memo.get(key)!;
};

type RiskStudent = Student & { riskScore?: number };

/** The students this user looks after: an advisor's own students; everyone for the faculty roles. */
async function studentsInScope(ctx: ToolContext): Promise<RiskStudent[]> {
  return memo(ctx, 'students', async () => {
    const all = await ctx.api.get<RiskStudent[]>('/advisor/students');
    if (ctx.caller.role === 'ACADEMIC_ADVISOR' && ctx.caller.advisorId) {
      const mine = all.filter(s => s.advisorId === ctx.caller.advisorId);
      return mine.length ? mine : all;
    }
    return all;
  });
}

async function registrationOverview(ctx: ToolContext): Promise<any | null> {
  return memo(ctx, 'overview', async () => {
    try {
      return await ctx.api.get('/registration/overview');
    } catch {
      return null;
    }
  });
}

async function offerings(ctx: ToolContext): Promise<CourseOffering[]> {
  return memo(ctx, 'offerings', () => ctx.api.get<CourseOffering[]>('/offerings'));
}

/** Find one student by name, student code or id among the students in scope. */
async function resolveStudent(ctx: ToolContext, query: string): Promise<RiskStudent> {
  const q = String(query || '').trim();
  if (!q) throw new ToolError(L(ctx.lang, 'اذكر اسم الطالب أو رقمه الجامعي.', 'Give the student name or code.'));
  const students = await studentsInScope(ctx);
  const exact = students.find(s => s.id === q || s.studentCode === q);
  if (exact) return exact;
  const found = bestMatches(
    q,
    students.map(s => ({ id: s.id, nameAr: plainName(s.nameAr), nameEn: plainName(s.nameEn), code: s.studentCode, s }))
  );
  if (found.length === 1) return found[0].s;
  if (found.length > 1) {
    const names = found.slice(0, 8).map(f => `${f.nameAr} (${f.code})`).join('، ');
    throw new ToolError(
      L(ctx.lang, `يوجد أكثر من طالب بهذا الاسم: ${names}. حدّد الاسم كاملاً أو الرقم الجامعي.`, `Several students match: ${names}. Give the full name or code.`)
    );
  }
  throw new ToolError(L(ctx.lang, `لم أجد طالباً باسم «${q}» ضمن طلابك.`, `No student named “${q}” among your students.`), 404);
}

const brief = (s: RiskStudent, stage?: string) => ({
  id: s.id,
  code: s.studentCode,
  name: plainName(s.nameAr),
  nameEn: plainName(s.nameEn),
  level: s.level,
  gpa: round2(s.cumulativeGpa),
  completedCredits: s.completedCredits,
  warnings: s.warningCount,
  consecutiveWarnings: s.consecutiveWarnings,
  risk: s.riskLevel,
  ...(stage ? { registration: stage } : {}),
});

function sortByRisk(list: RiskStudent[]): RiskStudent[] {
  const order: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
  return [...list].sort((a, b) => (order[b.riskLevel] || 0) - (order[a.riskLevel] || 0) || a.cumulativeGpa - b.cumulativeGpa);
}

const studentPageFor = (role: UserRole) =>
  role === 'ACADEMIC_ADVISOR' || role === 'ADMIN' ? 'advisor-students' : role === 'PROCESS_OFFICER' ? 'process-records' : null;

// ---------------------------------------------------------------------------
// tools

export const TOOLS: AssistantTool[] = [
  // ------------------------------------------------------------- everyone
  {
    name: 'get_bylaw_rules',
    kind: 'read',
    roles: 'all',
    description:
      'The academic bylaw values in force (dismissal after N consecutive / N total warnings, coursework/final marks, max absence %, training hours, graduation credits, GPA thresholds…). Use it to answer any question about the rules.',
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة قواعد اللائحة', 'Reading the bylaw rules'),
    run: async (_a, ctx) => {
      const rules = await ctx.api.get<any[]>('/admin/rules');
      return rules.map(r => ({ key: r.key, title: ctx.lang === 'ar' ? r.titleAr : r.titleEn, value: r.value, note: ctx.lang === 'ar' ? r.notesAr : r.notesEn }));
    },
  },
  {
    name: 'get_my_notifications',
    kind: 'read',
    roles: 'all',
    description: "The signed-in user's latest notifications (alerts, decisions, warnings).",
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة الإشعارات', 'Reading notifications'),
    run: async (_a, ctx) => {
      const list = await ctx.api.get<any[]>('/notifications');
      return {
        unread: list.filter(n => !n.read).length,
        latest: list.slice(0, 10).map(n => ({
          title: ctx.lang === 'ar' ? n.titleAr : n.titleEn,
          message: ctx.lang === 'ar' ? n.messageAr : n.messageEn,
          type: n.type,
          read: n.read,
          at: n.createdAt,
        })),
      };
    },
  },

  // ------------------------------------------------------------- screen (the pointer in the browser)
  {
    name: 'ui_open_page',
    kind: 'ui',
    roles: 'all',
    description:
      "Open a page of the app on the user's screen (the assistant's pointer clicks it in the navigation). Use it whenever the answer has a page that shows it, so the user sees it.",
    parameters: {
      type: 'object',
      properties: { page: { type: 'string', description: 'Page id from the PAGES list in the instructions.' } },
      required: ['page'],
    },
    label: (a, lang, role) => {
      const page = pageById(role, String(a.page || ''));
      return L(lang, `فتح صفحة «${page?.ar || a.page}»`, `Opening “${page?.en || a.page}”`);
    },
    ui: (a, ctx) => {
      const page = pageById(ctx.caller.role, String(a.page || ''));
      if (!page) throw new ToolError(`Unknown page "${a.page}". Use one of: ${pagesFor(ctx.caller.role).map(p => p.id).join(', ')}`);
      return { kind: 'open_page', page: page.id };
    },
  },
  {
    name: 'ui_search',
    kind: 'ui',
    roles: 'all',
    description: "Type text into the search box of the page that is open (e.g. a student's name) so the list shows it.",
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    label: (a, lang) => L(lang, `البحث عن «${a.text}»`, `Searching “${a.text}”`),
    ui: a => ({ kind: 'search', text: String(a.text || '').slice(0, 60) }),
  },
  {
    name: 'ui_click',
    kind: 'ui',
    roles: 'all',
    description:
      "Click a button, tab or filter on the open page by its visible label (e.g. 'GPA below 2', 'Critical', 'Not started', 'Download Excel'). Buttons that save or change data ask the user before clicking.",
    parameters: { type: 'object', properties: { target: { type: 'string', description: 'Visible label of the button/tab/filter.' } }, required: ['target'] },
    label: (a, lang) => L(lang, `الضغط على «${a.target}»`, `Clicking “${a.target}”`),
    ui: a => ({ kind: 'click', target: String(a.target || '').slice(0, 80) }),
  },
  {
    name: 'ui_highlight',
    kind: 'ui',
    roles: 'all',
    description: 'Point at and highlight something on the open page (a section title, a number, a row) with a short note.',
    parameters: {
      type: 'object',
      properties: { target: { type: 'string', description: 'Visible text of the thing to point at.' }, note: { type: 'string' } },
      required: ['target'],
    },
    label: (a, lang) => L(lang, `الإشارة إلى «${a.target}»`, `Pointing at “${a.target}”`),
    ui: a => ({ kind: 'highlight', target: String(a.target || '').slice(0, 80), note: a.note ? String(a.note).slice(0, 120) : undefined }),
  },

  // ------------------------------------------------------------- student (self)
  {
    name: 'get_my_academic_summary',
    kind: 'read',
    roles: ['STUDENT'],
    description:
      "The student's own record: GPA, credits, warnings, risk and its reasons, academic standing, current courses (with attendance and marks), failed courses, training.",
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة سجلك الأكاديمي', 'Reading your record'),
    run: async (_a, ctx) => studentProfile(ctx, ctx.caller.studentId!),
  },
  {
    name: 'get_my_course_recommendations',
    kind: 'read',
    roles: ['STUDENT'],
    description: 'Courses recommended to the student for next registration, best first, with the reason for each.',
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'حساب المقررات المقترحة', 'Ranking recommended courses'),
    run: async (_a, ctx) => {
      const recs = await ctx.api.get<any[]>(`/students/${ctx.caller.studentId}/recommendations`);
      return recs.slice(0, 8).map(r => ({
        code: r.courseCode,
        name: ctx.lang === 'ar' ? r.courseNameAr : r.courseNameEn,
        credits: r.credits,
        priority: r.priority,
        retake: r.isRetake,
        unlocks: r.unlocksCount,
        seats: r.availableSeats,
        why: (ctx.lang === 'ar' ? r.reasonsAr : r.reasonsEn)?.slice(0, 2),
      }));
    },
  },
  {
    name: 'get_my_gpa_plans',
    kind: 'read',
    roles: ['STUDENT'],
    description: 'The three plans (Conservative, Balanced, Aggressive) to raise the GPA: target, projected GPA, terms, courses to retake.',
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'حساب خطط تحسين المعدل', 'Computing GPA plans'),
    run: async (_a, ctx) => {
      const plans = await ctx.api.get<any[]>(`/students/${ctx.caller.studentId}/gpa-plans`);
      return plans.map(p => ({
        strategy: p.strategy,
        title: ctx.lang === 'ar' ? p.titleAr : p.titleEn,
        targetGpa: p.targetGpa,
        projectedGpa: p.projectedGpa,
        terms: p.semestersNeeded,
        credits: p.creditHoursTotal,
        risk: p.riskLevel,
        courses: (p.courses || []).slice(0, 6).map((c: any) => `${c.courseCode}${c.isRetake ? ' (إعادة)' : ''} → ${c.targetGrade}`),
      }));
    },
  },
  {
    name: 'get_my_study_plan',
    kind: 'read',
    roles: ['STUDENT'],
    description: "The student's plan until graduation: expected graduation term and the courses of each term.",
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة خطة التخرج', 'Reading the study plan'),
    run: async (_a, ctx) => {
      const plan = await ctx.api.get<any>(`/students/${ctx.caller.studentId}/study-plan`);
      return {
        status: plan.status,
        expectedGraduation: ctx.lang === 'ar' ? plan.expectedGraduationSemesterAr : plan.expectedGraduationSemesterEn,
        terms: (plan.semesters || []).slice(0, 8).map((s: any) => ({
          term: ctx.lang === 'ar' ? s.nameAr || s.semesterNameAr : s.nameEn || s.semesterNameEn,
          credits: s.totalCredits,
          courses: (s.courses || []).map((c: any) => c.courseCode || c.code),
        })),
      };
    },
  },
  {
    name: 'get_my_attendance',
    kind: 'read',
    roles: ['STUDENT'],
    description: "The student's attendance in each current course: absences, allowed absences, remaining, percentage, standing.",
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة الحضور والغياب', 'Reading attendance'),
    run: async (_a, ctx) => {
      const list = await ctx.api.get<any[]>('/attendance/me');
      return list.map(c => ({
        code: c.courseCode,
        name: ctx.lang === 'ar' ? c.courseNameAr : c.courseNameEn,
        absent: c.absent,
        allowed: c.allowedAbsences,
        remaining: c.remainingAbsences,
        attendancePercent: c.attendancePercent,
        standing: c.standing,
        lectureOpenNow: !!c.openSessionId,
      }));
    },
  },
  {
    name: 'get_my_registration_status',
    kind: 'read',
    roles: ['STUDENT'],
    description: "Where the student's registration for this term stands: request status, courses, advisor notes.",
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة حالة التسجيل', 'Reading registration status'),
    run: async (_a, ctx) => {
      const r = await ctx.api.get<any>(`/students/${ctx.caller.studentId}/registration-request`);
      const offs = await offerings(ctx);
      const req = r?.request;
      return {
        status: req?.status || 'NONE',
        courses: (req?.offeringIds || []).map((id: string) => offs.find(o => o.id === id)?.courseCode).filter(Boolean),
        advisorNotes: req?.advisorNotes || null,
        decidedBy: req?.decidedByName || null,
        firstTermAutomatic: !!r?.firstTermAutomatic,
      };
    },
  },
  {
    name: 'simulate_what_if',
    kind: 'read',
    roles: ['STUDENT'],
    description: 'What the GPA would become with hypothetical grades in some courses (sandbox: nothing is saved).',
    parameters: {
      type: 'object',
      properties: {
        grades: {
          type: 'array',
          items: {
            type: 'object',
            properties: { course_code: { type: 'string' }, grade: { type: 'string', description: 'A+, A, A-, B+, B, B-, C+, C, C-, D+, D, F' } },
            required: ['course_code', 'grade'],
          },
        },
      },
      required: ['grades'],
    },
    label: (_a, lang) => L(lang, 'محاكاة «ماذا لو؟»', 'Running a what-if'),
    run: async (a, ctx) => {
      const items = (Array.isArray(a.grades) ? a.grades : []).map((g: any) => ({
        courseCode: String(g.course_code || '').toUpperCase().replace(/^([A-Z]+)\s*(\d+)/, '$1 $2'),
        projectedGrade: String(g.grade || '').toUpperCase(),
      }));
      return ctx.api.send('POST', `/students/${ctx.caller.studentId}/what-if`, { items });
    },
  },
  {
    name: 'adopt_gpa_plan',
    kind: 'write',
    roles: ['STUDENT'],
    description: "Adopt one GPA recovery plan: its courses become the student's registration draft for this term (the student still sends it to the advisor).",
    parameters: {
      type: 'object',
      properties: { strategy: { type: 'string', enum: ['Conservative', 'Balanced', 'Aggressive'] } },
      required: ['strategy'],
    },
    label: (a, lang) => L(lang, `تجهيز خطة «${a.strategy}»`, `Preparing the “${a.strategy}” plan`),
    propose: async (a, ctx) => {
      const plans = await ctx.api.get<any[]>(`/students/${ctx.caller.studentId}/gpa-plans`);
      const plan = plans.find(p => p.strategy === a.strategy);
      if (!plan) return { error: 'Plan not found' };
      return {
        titleAr: `اعتماد خطة «${plan.titleAr}» لتحسين المعدل`,
        titleEn: `Adopt the “${plan.titleEn}” GPA plan`,
        lines: [
          `${L(ctx.lang, 'المعدل المتوقع', 'Projected GPA')}: ${plan.projectedGpa}`,
          `${L(ctx.lang, 'المقررات', 'Courses')}: ${(plan.courses || []).map((c: any) => c.courseCode).join('، ')}`,
          L(ctx.lang, 'ستصبح مسودة تسجيلك هذا الفصل (ترسلها أنت للمرشد).', 'They become your registration draft (you send it to the advisor).'),
        ],
        request: { method: 'POST', path: `/students/${ctx.caller.studentId}/recovery-plan/adopt`, body: { strategy: plan.strategy } },
        doneAr: `تم اعتماد خطة «${plan.titleAr}» وأصبحت مقرراتها مسودة تسجيلك.`,
        doneEn: `The “${plan.titleEn}” plan is now your registration draft.`,
        afterPage: 'student-registration',
      };
    },
  },
  {
    name: 'send_recommended_schedule_to_advisor',
    kind: 'write',
    roles: ['STUDENT'],
    description:
      "Build this term's recommended schedule (best courses, clash-free sections within the credit limit) and send it to the advisor for approval. Optionally only some course codes.",
    parameters: {
      type: 'object',
      properties: {
        course_codes: { type: 'array', items: { type: 'string' }, description: 'Optional subset of the recommended courses.' },
        note: { type: 'string', description: 'Optional note to the advisor.' },
      },
    },
    label: (_a, lang) => L(lang, 'تجهيز الجدول المقترح', 'Preparing the recommended schedule'),
    propose: async (a, ctx) => {
      const rec = await ctx.api.get<any>(`/students/${ctx.caller.studentId}/registration-recommendation`);
      let items: any[] = rec?.recommendedCourses || [];
      const wanted = (Array.isArray(a.course_codes) ? a.course_codes : []).map((c: string) => normalizeArabic(c).replace(/\s+/g, ''));
      if (wanted.length) items = items.filter(i => wanted.includes(normalizeArabic(i.courseCode).replace(/\s+/g, '')));
      if (!items.length) return { error: L(ctx.lang, 'لا توجد مقررات مقترحة متاحة للتسجيل الآن.', 'No recommended courses are available now.') };
      const credits = items.reduce((s, i) => s + (i.credits || 0), 0);
      return {
        titleAr: 'إرسال جدولك المقترح للمرشد',
        titleEn: 'Send your recommended schedule to the advisor',
        lines: [
          ...items.map(i => `${i.courseCode} — ${ctx.lang === 'ar' ? i.courseNameAr : i.courseNameEn} (${ctx.lang === 'ar' ? i.daysAr : i.daysEn} ${ctx.lang === 'ar' ? i.timeRangeAr : i.timeRangeEn})`),
          `${L(ctx.lang, 'الساعات', 'Credits')}: ${credits} / ${rec.maxAllowedCredits}`,
        ],
        request: {
          method: 'POST',
          path: `/students/${ctx.caller.studentId}/submit-proposed-schedule`,
          body: { offeringIds: items.map(i => i.offeringId), notes: a.note ? String(a.note).slice(0, 300) : '' },
        },
        doneAr: `أُرسل جدولك (${items.length} مقررات، ${credits} ساعة) إلى المرشد وينتظر الاعتماد.`,
        doneEn: `Your schedule (${items.length} courses, ${credits} credits) was sent to your advisor.`,
        afterPage: 'student-registration',
      };
    },
  },

  // ------------------------------------------------------------- advising / faculty
  {
    name: 'find_students',
    kind: 'read',
    roles: STAFF_VIEW,
    description:
      'Search the students the user looks after (an advisor: their own students). Filters are optional and combined. Returns id, code, name, level, GPA, credits, warnings, risk and registration stage. Sorted by risk then GPA.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Part of the name or the student code.' },
        max_gpa: { type: 'number', description: 'Only GPA strictly below this (e.g. 2 for "below 2").' },
        min_gpa: { type: 'number' },
        risk_levels: { type: 'array', items: { type: 'string', enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] } },
        level: { type: 'number', description: 'Study level 1-4.' },
        min_warnings: { type: 'number' },
        registration_stage: { type: 'string', enum: ['NOT_STARTED', 'DRAFT', 'PENDING', 'CHANGES_REQUESTED', 'REGISTERED'] },
        transfer_only: { type: 'boolean' },
        limit: { type: 'number', description: 'Max rows (default 25).' },
      },
    },
    label: (_a, lang) => L(lang, 'البحث في بيانات الطلاب', 'Searching the students'),
    run: async (a, ctx) => {
      let list = await studentsInScope(ctx);
      const overview = await registrationOverview(ctx);
      const stageOf = new Map<string, string>((overview?.rows || []).map((r: any) => [r.studentId, r.stage]));
      if (a.name) {
        const found = bestMatches(String(a.name), list.map(s => ({ id: s.id, nameAr: plainName(s.nameAr), nameEn: plainName(s.nameEn), code: s.studentCode })));
        const ids = new Set(found.map(f => f.id));
        list = list.filter(s => ids.has(s.id));
      }
      if (typeof a.max_gpa === 'number') list = list.filter(s => s.cumulativeGpa < a.max_gpa);
      if (typeof a.min_gpa === 'number') list = list.filter(s => s.cumulativeGpa >= a.min_gpa);
      if (Array.isArray(a.risk_levels) && a.risk_levels.length) list = list.filter(s => a.risk_levels.includes(s.riskLevel));
      if (typeof a.level === 'number') list = list.filter(s => Number(s.level) === Number(a.level));
      if (typeof a.min_warnings === 'number') list = list.filter(s => (s.warningCount || 0) >= a.min_warnings);
      if (a.registration_stage) list = list.filter(s => stageOf.get(s.id) === a.registration_stage);
      if (a.transfer_only) list = list.filter(s => s.admissionType === 'TRANSFER');
      const sorted = sortByRisk(list);
      const limit = Math.min(60, Math.max(1, Number(a.limit) || 25));
      return {
        total: sorted.length,
        shown: Math.min(limit, sorted.length),
        students: sorted.slice(0, limit).map(s => brief(s, stageOf.get(s.id))),
      };
    },
  },
  {
    name: 'get_student_profile',
    kind: 'read',
    roles: STAFF_VIEW,
    description:
      "Everything about one student (by name or code): GPA and previous GPA, credits, warnings, risk score and reasons, academic standing, failed and current courses with attendance and marks, registration this term, training, plan status. Use it for 'how is X doing / what are X's circumstances'.",
    parameters: { type: 'object', properties: { student: { type: 'string', description: 'Name, student code or id.' } }, required: ['student'] },
    label: (a, lang) => L(lang, `قراءة ملف الطالب «${a.student}»`, `Reading ${a.student}'s file`),
    run: async (a, ctx) => {
      const s = await resolveStudent(ctx, a.student);
      return studentProfile(ctx, s.id);
    },
  },
  {
    name: 'ui_open_student',
    kind: 'ui',
    roles: ['ACADEMIC_ADVISOR', 'ADMIN', 'PROCESS_OFFICER'],
    description: "Show one student on the screen: opens the students page, searches the name and opens the student's record.",
    parameters: { type: 'object', properties: { student: { type: 'string', description: 'Name, code or id.' } }, required: ['student'] },
    label: (a, lang) => L(lang, `عرض الطالب «${a.student}»`, `Showing ${a.student}`),
    ui: () => null, // resolved in runUiTool (needs the student list)
  },
  {
    name: 'get_registration_followup',
    kind: 'read',
    roles: STAFF_VIEW,
    description:
      "This term's registration progress of the user's students: how many in each stage (not started, draft, waiting for advisor, returned for changes, registered) and who they are.",
    parameters: {
      type: 'object',
      properties: { stage: { type: 'string', enum: ['NOT_STARTED', 'DRAFT', 'PENDING', 'CHANGES_REQUESTED', 'REGISTERED'], description: 'List the students of this stage.' } },
    },
    label: (_a, lang) => L(lang, 'قراءة متابعة التسجيل', 'Reading registration follow-up'),
    run: async (a, ctx) => {
      const o = await registrationOverview(ctx);
      if (!o) throw new ToolError(L(ctx.lang, 'متابعة التسجيل غير متاحة لدورك.', 'Registration follow-up is not available for your role.'), 403);
      const rows = a.stage ? o.rows.filter((r: any) => r.stage === a.stage) : o.rows.filter((r: any) => r.stage !== 'REGISTERED');
      return {
        term: ctx.lang === 'ar' ? o.semesterNameAr : o.semesterNameEn,
        counts: o.counts,
        students: rows.slice(0, 40).map((r: any) => ({
          id: r.studentId,
          code: r.studentCode,
          name: ctx.lang === 'ar' ? r.nameAr : r.nameEn,
          level: r.level,
          gpa: r.cumulativeGpa,
          stage: r.stage,
          stageAr: STAGE_AR[r.stage],
          registeredCredits: r.registeredCredits,
          requested: r.requestedCourses,
        })),
        listed: Math.min(40, rows.length),
        totalInList: rows.length,
      };
    },
  },
  {
    name: 'list_registration_requests',
    kind: 'read',
    roles: ADVISING,
    description: 'Registration requests (term schedules) the students sent and that wait for the advisor, with courses, credits and any bylaw problems.',
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة طلبات التسجيل المعلّقة', 'Reading pending requests'),
    run: async (_a, ctx) => {
      const list = await ctx.api.get<any[]>('/advisor/registration-requests');
      return list
        .filter(r => r.request.status === 'PENDING')
        .map(r => ({
          requestId: r.request.id,
          student: ctx.lang === 'ar' ? r.student.nameAr : r.student.nameEn,
          code: r.student.studentCode,
          gpa: r.student.cumulativeGpa,
          risk: r.student.riskLevel,
          courses: r.offerings.map((o: any) => o.courseCode),
          credits: r.totalCredits,
          maxCredits: r.maxAllowedCredits,
          problems: r.validation && !r.validation.valid ? (r.validation.errorsAr || r.validation.errorsEn || []).slice(0, 4) : [],
          studentNote: r.request.studentNotes || null,
        }));
    },
  },
  {
    name: 'decide_registration_request',
    kind: 'write',
    roles: ADVISING,
    description:
      "Approve a student's pending registration request (registers the courses) or return it for changes with a note. Identify the student by name or code.",
    parameters: {
      type: 'object',
      properties: {
        student: { type: 'string' },
        decision: { type: 'string', enum: ['APPROVE', 'REQUEST_CHANGES'] },
        note: { type: 'string', description: 'Required when returning for changes.' },
      },
      required: ['student', 'decision'],
    },
    label: (a, lang) => L(lang, `تجهيز قرار طلب «${a.student}»`, `Preparing the decision for ${a.student}`),
    propose: async (a, ctx) => {
      const s = await resolveStudent(ctx, a.student);
      const list = await ctx.api.get<any[]>('/advisor/registration-requests');
      const r = list.find(x => x.student.id === s.id && x.request.status === 'PENDING');
      if (!r) return { error: L(ctx.lang, `لا يوجد طلب تسجيل معلّق للطالب ${plainName(s.nameAr)}.`, `${plainName(s.nameEn)} has no pending request.`) };
      const approve = a.decision === 'APPROVE';
      const note = String(a.note || '').trim();
      if (!approve && !note) return { error: L(ctx.lang, 'اكتب للطالب المطلوب تعديله.', 'Say what the student should change.') };
      const problems = r.validation && !r.validation.valid ? r.validation.errorsAr || [] : [];
      return {
        titleAr: approve ? `اعتماد جدول ${plainName(s.nameAr)} وتسجيل مقرراته` : `إعادة جدول ${plainName(s.nameAr)} للتعديل`,
        titleEn: approve ? `Approve ${plainName(s.nameEn)}'s schedule` : `Return ${plainName(s.nameEn)}'s schedule`,
        lines: [
          `${L(ctx.lang, 'المقررات', 'Courses')}: ${r.offerings.map((o: any) => o.courseCode).join('، ')} (${r.totalCredits} ${L(ctx.lang, 'ساعة', 'credits')})`,
          ...(note ? [`${L(ctx.lang, 'ملاحظة', 'Note')}: ${note}`] : []),
          ...problems.slice(0, 3).map((p: string) => `⚠ ${p}`),
        ],
        request: { method: 'POST', path: `/advisor/registration-requests/${r.request.id}/decision`, body: { decision: a.decision, notes: note } },
        doneAr: approve ? `تم اعتماد جدول ${plainName(s.nameAr)} وتسجيل مقرراته رسمياً.` : `أُعيد جدول ${plainName(s.nameAr)} مع ملاحظتك.`,
        doneEn: approve ? `${plainName(s.nameEn)}'s schedule is approved and registered.` : `${plainName(s.nameEn)}'s schedule was returned with your note.`,
        afterPage: 'advisor-plans',
      };
    },
  },
  {
    name: 'register_courses_for_student',
    kind: 'write',
    roles: ADVISING,
    description:
      'Register courses for a student directly (the advisor for their own students, the admin for anyone). Picks open, clash-free sections. If the bylaw blocks it (prerequisite, credit limit, clash), say why; an exception needs a written reason.',
    parameters: {
      type: 'object',
      properties: {
        student: { type: 'string' },
        course_codes: { type: 'array', items: { type: 'string' }, description: 'e.g. ["CS 301", "MA 211"]' },
        exception_reason: { type: 'string', description: 'Only when registering despite a bylaw problem.' },
      },
      required: ['student', 'course_codes'],
    },
    label: (a, lang) => L(lang, `تجهيز تسجيل مقررات لـ «${a.student}»`, `Preparing registration for ${a.student}`),
    propose: async (a, ctx) => {
      const s = await resolveStudent(ctx, a.student);
      const codes = (Array.isArray(a.course_codes) ? a.course_codes : [])
        .map((c: string) => String(c).toUpperCase().replace(/^([A-Z]+)\s*-?\s*(\d+)$/, '$1 $2').trim())
        .filter(Boolean);
      if (!codes.length) return { error: 'No course codes' };
      const all = await offerings(ctx);
      const taken = all.filter(o => s.records.some(r => r.offeringId === o.id && (r.status === 'IN_PROGRESS' || r.status === 'ENROLLED')));
      const { picked, missing } = pickSections(codes, all, taken);
      if (!picked.length) return { error: L(ctx.lang, `لا توجد شعب متاحة بمقاعد للمقررات: ${codes.join('، ')}.`, `No open sections for ${codes.join(', ')}.`) };
      const check = await ctx.api.send<any>('POST', `/registration/students/${s.id}/check`, { offeringIds: picked.map(o => o.id) });
      const hard = (check.issues || []).filter((i: any) => i.hard);
      const soft = (check.issues || []).filter((i: any) => !i.hard);
      if (hard.length) return { error: hard.map((i: any) => (ctx.lang === 'ar' ? i.ar : i.en)).join(' | ') };
      const reason = String(a.exception_reason || '').trim();
      if (soft.length && !reason) {
        return {
          error:
            L(ctx.lang, 'التسجيل يخالف اللائحة: ', 'The bylaw blocks it: ') +
            soft.map((i: any) => (ctx.lang === 'ar' ? i.ar : i.en)).join(' | ') +
            L(ctx.lang, ' — يلزم سبب مكتوب لتسجيله استثناءً.', ' — an exception needs a written reason.'),
        };
      }
      return {
        titleAr: `تسجيل ${picked.length} مقرر للطالب ${plainName(s.nameAr)}${soft.length ? ' (استثناء)' : ''}`,
        titleEn: `Register ${picked.length} course(s) for ${plainName(s.nameEn)}${soft.length ? ' (exception)' : ''}`,
        lines: [
          ...picked.map(o => `${o.courseCode} — ${o.sectionCode || ''} ${ctx.lang === 'ar' ? o.lectureDayTimeAr : o.lectureDayTimeEn}`),
          `${L(ctx.lang, 'إجمالي الساعات بعد التسجيل', 'Credits after')}: ${check.totalCredits} / ${check.maxAllowedCredits}`,
          ...(missing.length ? [`${L(ctx.lang, 'بلا شعب متاحة', 'No open section')}: ${missing.join('، ')}`] : []),
          ...soft.map((i: any) => `⚠ ${ctx.lang === 'ar' ? i.ar : i.en}`),
          ...(reason ? [`${L(ctx.lang, 'سبب الاستثناء', 'Exception reason')}: ${reason}`] : []),
        ],
        request: {
          method: 'POST',
          path: `/registration/students/${s.id}/enroll`,
          body: { offeringIds: picked.map(o => o.id), override: soft.length > 0, reason, note: 'عبر المساعد الذكي' },
        },
        doneAr: `تم تسجيل ${picked.map(o => o.courseCode).join('، ')} للطالب ${plainName(s.nameAr)}.`,
        doneEn: `Registered ${picked.map(o => o.courseCode).join(', ')} for ${plainName(s.nameEn)}.`,
        danger: soft.length > 0,
        afterPage: ctx.caller.role === 'ADMIN' ? 'admin-registration' : 'advisor-registration',
      };
    },
  },
  {
    name: 'send_message_to_students',
    kind: 'write',
    roles: MESSAGING,
    description:
      "Send an in-app notification/message to students (an advisor: only their own). Give names, or the same filters as find_students (e.g. max_gpa 2, registration_stage NOT_STARTED). Write the message in the user's language.",
    parameters: {
      type: 'object',
      properties: {
        students: { type: 'array', items: { type: 'string' }, description: 'Names or codes. Leave empty to use the filters.' },
        max_gpa: { type: 'number' },
        risk_levels: { type: 'array', items: { type: 'string', enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] } },
        registration_stage: { type: 'string', enum: ['NOT_STARTED', 'DRAFT', 'PENDING', 'CHANGES_REQUESTED', 'REGISTERED'] },
        title: { type: 'string' },
        message: { type: 'string' },
      },
      required: ['title', 'message'],
    },
    label: (_a, lang) => L(lang, 'تجهيز الرسالة للطلاب', 'Preparing the message'),
    propose: async (a, ctx) => {
      let targets: RiskStudent[] = [];
      if (Array.isArray(a.students) && a.students.length) {
        for (const n of a.students.slice(0, 50)) targets.push(await resolveStudent(ctx, String(n)));
      } else {
        let list = await studentsInScope(ctx);
        const overview = await registrationOverview(ctx);
        const stageOf = new Map<string, string>((overview?.rows || []).map((r: any) => [r.studentId, r.stage]));
        if (typeof a.max_gpa === 'number') list = list.filter(s => s.cumulativeGpa < a.max_gpa);
        if (Array.isArray(a.risk_levels) && a.risk_levels.length) list = list.filter(s => a.risk_levels.includes(s.riskLevel));
        if (a.registration_stage) list = list.filter(s => stageOf.get(s.id) === a.registration_stage);
        if (typeof a.max_gpa !== 'number' && !a.risk_levels?.length && !a.registration_stage) {
          return { error: L(ctx.lang, 'حدّد الطلاب بالاسم أو بشرط (المعدل، الخطر، مرحلة التسجيل).', 'Name the students or give a filter.') };
        }
        targets = list;
      }
      targets = [...new Map(targets.map(t => [t.id, t])).values()];
      if (!targets.length) return { error: L(ctx.lang, 'لا يوجد طلاب يطابقون هذا الشرط.', 'No students match.') };
      const title = String(a.title || '').slice(0, 120);
      const message = String(a.message || '').slice(0, 1000);
      const names = targets.slice(0, 6).map(t => plainName(ctx.lang === 'ar' ? t.nameAr : t.nameEn)).join('، ');
      return {
        titleAr: `إرسال رسالة إلى ${targets.length} طالب`,
        titleEn: `Send a message to ${targets.length} student(s)`,
        lines: [
          `${L(ctx.lang, 'إلى', 'To')}: ${names}${targets.length > 6 ? L(ctx.lang, ` و${targets.length - 6} آخرين`, ` and ${targets.length - 6} more`) : ''}`,
          `${L(ctx.lang, 'العنوان', 'Title')}: ${title}`,
          `${L(ctx.lang, 'النص', 'Message')}: ${message}`,
        ],
        request: { method: 'POST', path: '/notifications/send', body: { studentIds: targets.map(t => t.id), title, message } },
        doneAr: `أُرسلت الرسالة إلى ${targets.length} طالب وستظهر في إشعاراتهم.`,
        doneEn: `Message sent to ${targets.length} student(s).`,
      };
    },
  },
  {
    name: 'list_training_reviews',
    kind: 'read',
    roles: ADVISING,
    description: 'Summer-training submissions (with uploaded proof) waiting for the advisor to accept or reject.',
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة طلبات التدريب الصيفي', 'Reading training submissions'),
    run: async (_a, ctx) => {
      const list = await ctx.api.get<any[]>('/training/review?status=PENDING');
      return list.slice(0, 30).map(t => ({
        id: t.id,
        student: ctx.lang === 'ar' ? plainName(t.studentNameAr) : plainName(t.studentNameEn),
        code: t.studentCode,
        company: t.company,
        hours: t.hours,
        weeks: t.periodWeeks,
        hasProof: !!t.proofFileName,
      }));
    },
  },
  {
    name: 'review_training_submission',
    kind: 'write',
    roles: ADVISING,
    description: "Accept or reject a student's pending summer-training submission (by student name).",
    parameters: {
      type: 'object',
      properties: { student: { type: 'string' }, decision: { type: 'string', enum: ['ACCEPT', 'REJECT'] }, notes: { type: 'string' } },
      required: ['student', 'decision'],
    },
    label: (a, lang) => L(lang, `تجهيز قرار تدريب «${a.student}»`, `Preparing training decision for ${a.student}`),
    propose: async (a, ctx) => {
      const s = await resolveStudent(ctx, a.student);
      const list = await ctx.api.get<any[]>('/training/review?status=PENDING');
      const t = list.find(x => x.studentId === s.id);
      if (!t) return { error: L(ctx.lang, `لا يوجد تدريب معلّق للطالب ${plainName(s.nameAr)}.`, `No pending training for ${plainName(s.nameEn)}.`) };
      const accept = a.decision === 'ACCEPT';
      return {
        titleAr: `${accept ? 'قبول' : 'رفض'} تدريب ${plainName(s.nameAr)}`,
        titleEn: `${accept ? 'Accept' : 'Reject'} ${plainName(s.nameEn)}'s training`,
        lines: [`${t.company} — ${t.hours} ${L(ctx.lang, 'ساعة', 'hours')}`, ...(a.notes ? [`${L(ctx.lang, 'ملاحظة', 'Note')}: ${a.notes}`] : [])],
        request: { method: 'POST', path: `/training/${t.id}/review`, body: { decision: a.decision, notes: String(a.notes || '') } },
        doneAr: `تم ${accept ? 'قبول' : 'رفض'} تدريب ${plainName(s.nameAr)}.`,
        doneEn: `${plainName(s.nameEn)}'s training was ${accept ? 'accepted' : 'rejected'}.`,
        danger: !accept,
      };
    },
  },
  {
    name: 'get_department_stats',
    kind: 'read',
    roles: ['DEPARTMENT_HEAD', 'ADMIN', 'PROCESS_OFFICER'],
    description: 'Department indicators: students, risk distribution, GPA below 2, courses with most failures, fullest sections, tracks.',
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'حساب مؤشرات القسم', 'Computing department indicators'),
    run: async (_a, ctx) => {
      const d = await ctx.api.get<any>('/department/analytics');
      return {
        totalStudents: d.totalStudents,
        risk: d.riskSummary,
        failureHotspots: (d.hotspots || []).slice(0, 5).map((h: any) => ({ code: h.code, name: ctx.lang === 'ar' ? h.nameAr : h.nameEn, failures: h.count })),
        fullestSections: [...(d.seatStats || [])]
          .sort((a: any, b: any) => b.pressurePct - a.pressurePct)
          .slice(0, 5)
          .map((s: any) => ({ code: s.courseCode, enrolled: s.enrolledCount, capacity: s.capacity, pressurePct: s.pressurePct })),
        tracks: d.trackDistribution,
        expectedGraduationDelays: d.expectedGraduationDelays,
      };
    },
  },

  // ------------------------------------------------------------- teaching
  {
    name: 'list_my_sections',
    kind: 'read',
    roles: TEACHING,
    description: "The sections the user teaches/assists this term with roster size, attendance average, students at risk of deprivation, and any open session.",
    parameters: { type: 'object', properties: {} },
    label: (_a, lang) => L(lang, 'قراءة شُعبك', 'Reading your sections'),
    run: async (_a, ctx) => {
      const list = await ctx.api.get<any[]>('/attendance/sections');
      return list.map(s => ({
        offeringId: s.offering.id,
        code: s.offering.courseCode,
        section: s.offering.sectionCode,
        name: ctx.lang === 'ar' ? s.courseNameAr : s.courseNameEn,
        role: s.role,
        students: s.rosterCount,
        sessionsHeld: s.heldSessions,
        avgAttendance: s.averageAttendance,
        atRisk: s.atRiskCount,
        deprived: s.deprivedCount,
        openSession: !!s.openSessionId,
      }));
    },
  },
  {
    name: 'get_course_students',
    kind: 'read',
    roles: ['INSTRUCTOR', 'ADMIN'],
    description: "Students of one of the instructor's courses this term with their coursework and final marks.",
    parameters: { type: 'object', properties: { course_code: { type: 'string' } }, required: ['course_code'] },
    label: (a, lang) => L(lang, `قراءة طلاب ${a.course_code}`, `Reading ${a.course_code} students`),
    run: async (a, ctx) => {
      const code = normCode(a.course_code);
      const list = await ctx.api.get<any[]>(`/instructor/courses/${encodeURIComponent(code)}/students`);
      return list.map(x => ({
        id: x.studentId,
        code: x.studentCode,
        name: plainName(ctx.lang === 'ar' ? x.nameAr : x.nameEn),
        coursework: x.record?.courseworkMark ?? null,
        final: x.record?.finalMark ?? null,
        grade: x.record?.grade ?? null,
        attendance: x.record?.attendancePercentage ?? null,
      }));
    },
  },
  {
    name: 'get_attendance_report',
    kind: 'read',
    roles: TEACHING,
    description: 'Absence report of one of the user’s sections (by course code): each student’s absences, allowed, standing.',
    parameters: { type: 'object', properties: { course_code: { type: 'string' } }, required: ['course_code'] },
    label: (a, lang) => L(lang, `قراءة تقرير غياب ${a.course_code}`, `Reading ${a.course_code} absences`),
    run: async (a, ctx) => {
      const sections = await ctx.api.get<any[]>('/attendance/sections');
      const code = normCode(a.course_code);
      const sec = sections.find(s => s.offering.courseCode === code);
      if (!sec) throw new ToolError(L(ctx.lang, `لا تدرّس ${code} هذا الفصل.`, `You do not teach ${code} this term.`), 404);
      const report = await ctx.api.get<any>(`/attendance/sections/${sec.offering.id}/report`);
      return {
        course: code,
        sessions: report.sessions?.length || 0,
        students: (report.students || []).map((x: any) => ({
          name: plainName(ctx.lang === 'ar' ? x.nameAr : x.nameEn),
          code: x.studentCode,
          absent: x.absent,
          allowed: x.allowedAbsences,
          percent: x.attendancePercent,
          standing: x.standing,
        })),
      };
    },
  },
  {
    name: 'save_student_grade',
    kind: 'write',
    roles: ['INSTRUCTOR', 'ADMIN'],
    description: "Enter a student's coursework (out of 40) and final exam (out of 60) marks in one of the instructor's courses.",
    parameters: {
      type: 'object',
      properties: { course_code: { type: 'string' }, student: { type: 'string' }, coursework: { type: 'number' }, final: { type: 'number' } },
      required: ['course_code', 'student', 'coursework', 'final'],
    },
    label: (a, lang) => L(lang, `تجهيز رصد درجة «${a.student}»`, `Preparing ${a.student}'s marks`),
    propose: async (a, ctx) => {
      const code = normCode(a.course_code);
      const list = await ctx.api.get<any[]>(`/instructor/courses/${encodeURIComponent(code)}/students`);
      const found = bestMatches(String(a.student), list.map(x => ({ id: x.studentId, nameAr: plainName(x.nameAr), nameEn: plainName(x.nameEn), code: x.studentCode })));
      if (found.length !== 1) {
        return { error: found.length ? L(ctx.lang, 'أكثر من طالب بهذا الاسم؛ حدّد الاسم كاملاً.', 'Several match; give the full name.') : L(ctx.lang, `الطالب غير مسجل في ${code} عندك.`, `Not in your ${code} section.`) };
      }
      const cw = Number(a.coursework);
      const fin = Number(a.final);
      if (!(cw >= 0 && cw <= 40) || !(fin >= 0 && fin <= 60)) return { error: L(ctx.lang, 'أعمال السنة من 40 والنهائي من 60.', 'Coursework is out of 40, final out of 60.') };
      const st = found[0];
      return {
        titleAr: `رصد درجات ${st.nameAr} في ${code}`,
        titleEn: `Enter ${st.nameEn}'s marks in ${code}`,
        lines: [`${L(ctx.lang, 'أعمال السنة', 'Coursework')}: ${cw} / 40`, `${L(ctx.lang, 'النهائي', 'Final')}: ${fin} / 60`, `${L(ctx.lang, 'المجموع', 'Total')}: ${cw + fin} / 100`],
        request: { method: 'POST', path: `/instructor/courses/${encodeURIComponent(code)}/grades`, body: { studentId: st.id, courseworkMark: cw, finalMark: fin } },
        doneAr: `تم رصد درجات ${st.nameAr} في ${code}: ${cw + fin} من 100.`,
        doneEn: `${st.nameEn}'s marks in ${code} are saved: ${cw + fin}/100.`,
        afterPage: 'instructor-grades',
      };
    },
  },

  // ------------------------------------------------------------- administration
  {
    name: 'update_section_capacity',
    kind: 'write',
    roles: ['ADMIN'],
    description: 'Change the seat capacity of a course section (admin).',
    parameters: {
      type: 'object',
      properties: { course_code: { type: 'string' }, section: { type: 'string', description: 'Optional section code if the course has several.' }, capacity: { type: 'number' } },
      required: ['course_code', 'capacity'],
    },
    label: (a, lang) => L(lang, `تجهيز تعديل سعة ${a.course_code}`, `Preparing ${a.course_code} capacity`),
    propose: async (a, ctx) => {
      const code = normCode(a.course_code);
      let secs = (await offerings(ctx)).filter(o => o.courseCode === code);
      if (a.section) secs = secs.filter(o => normalizeArabic(o.sectionCode || '').includes(normalizeArabic(String(a.section))));
      if (secs.length !== 1) {
        return { error: secs.length ? L(ctx.lang, `للمقرر ${code} أكثر من شعبة: ${secs.map(s => s.sectionCode).join('، ')}. حدّد الشعبة.`, `${code} has several sections.`) : `No section for ${code}` };
      }
      const cap = Math.round(Number(a.capacity));
      if (!(cap > 0 && cap <= 500)) return { error: 'Capacity must be 1-500' };
      const s = secs[0];
      if (cap === s.capacity) return { error: L(ctx.lang, `سعة ${code} الحالية ${cap} بالفعل.`, `${code} already has ${cap} seats.`) };
      if (cap < s.enrolledCount) return { error: L(ctx.lang, `لا يمكن أن تقل السعة عن المسجلين (${s.enrolledCount}).`, `Capacity cannot be below enrolled (${s.enrolledCount}).`) };
      return {
        titleAr: `تعديل سعة ${code} ${s.sectionCode || ''}`,
        titleEn: `Change ${code} ${s.sectionCode || ''} capacity`,
        lines: [`${L(ctx.lang, 'من', 'From')} ${s.capacity} ${L(ctx.lang, 'إلى', 'to')} ${cap}`, `${L(ctx.lang, 'المسجلون الآن', 'Enrolled')}: ${s.enrolledCount}`],
        request: { method: 'POST', path: `/offerings/${s.id}/capacity`, body: { capacity: cap } },
        doneAr: `أصبحت سعة ${code} ${cap} مقعداً.`,
        doneEn: `${code} now has ${cap} seats.`,
        afterPage: 'admin-offerings',
      };
    },
  },
  {
    name: 'update_bylaw_rule',
    kind: 'write',
    roles: ['ADMIN'],
    description: 'Change the value of a bylaw rule (admin). Find the rule key with get_bylaw_rules first.',
    parameters: { type: 'object', properties: { key: { type: 'string' }, value: { type: 'string' } }, required: ['key', 'value'] },
    label: (a, lang) => L(lang, `تجهيز تعديل قاعدة «${a.key}»`, `Preparing rule “${a.key}”`),
    propose: async (a, ctx) => {
      const rules = await ctx.api.get<any[]>('/admin/rules');
      const rule = rules.find(r => r.key === a.key) || rules.find(r => normalizeArabic(r.titleAr).includes(normalizeArabic(String(a.key))));
      if (!rule) return { error: `Unknown rule ${a.key}` };
      const value = isNaN(Number(a.value)) ? String(a.value) : Number(a.value);
      return {
        titleAr: `تعديل قاعدة «${rule.titleAr}»`,
        titleEn: `Change rule “${rule.titleEn}”`,
        lines: [`${L(ctx.lang, 'من', 'From')} ${rule.value} ${L(ctx.lang, 'إلى', 'to')} ${value}`, L(ctx.lang, 'تُطبق القيمة الجديدة فوراً على كل الطلاب.', 'Applies to every student at once.')],
        request: { method: 'POST', path: `/admin/rules/${rule.id}`, body: { value } },
        doneAr: `تم تعديل «${rule.titleAr}» إلى ${value}.`,
        doneEn: `“${rule.titleEn}” is now ${value}.`,
        danger: true,
        afterPage: 'admin-rules',
      };
    },
  },
  {
    name: 'download_excel',
    kind: 'ui',
    roles: STAFF_VIEW.concat(['INSTRUCTOR', 'TEACHING_ASSISTANT']),
    description:
      "Download an Excel file to the user's computer: 'registration_followup' (optionally one stage), 'course_roster' (students of a course), 'attendance_report' (a section's absences, teaching roles).",
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string', enum: ['registration_followup', 'course_roster', 'attendance_report'] },
        stage: { type: 'string', enum: ['NOT_STARTED', 'DRAFT', 'PENDING', 'CHANGES_REQUESTED', 'REGISTERED'] },
        course_code: { type: 'string' },
      },
      required: ['file'],
    },
    label: (_a, lang) => L(lang, 'تجهيز ملف Excel', 'Preparing the Excel file'),
    ui: () => null, // resolved in runUiTool
  },
];

function normCode(raw: unknown): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .replace(/^([A-Z]+)\s*-?\s*(\d+)$/, '$1 $2')
    .trim();
}

/** A compact, model-friendly picture of one student. */
async function studentProfile(ctx: ToolContext, studentId: string) {
  if (!studentId) throw new ToolError('No student');
  const s = await ctx.api.get<any>(`/students/${encodeURIComponent(studentId)}`);
  const overview = ctx.caller.role === 'STUDENT' ? null : await registrationOverview(ctx);
  const row = overview?.rows?.find((r: any) => r.studentId === s.id);
  const name = (x: any) => (ctx.lang === 'ar' ? x.courseNameAr : x.courseNameEn) || x.courseCode;
  const failed = (s.records || []).filter((r: any) => r.status === 'FAILED');
  const current = (s.records || []).filter((r: any) => r.status === 'IN_PROGRESS' || r.status === 'ENROLLED');
  const passed = (s.records || []).filter((r: any) => r.status === 'PASSED');
  return {
    id: s.id,
    code: s.studentCode,
    name: plainName(ctx.lang === 'ar' ? s.nameAr : s.nameEn),
    level: s.level,
    track: s.track,
    advisor: plainName(s.advisorName),
    admission: s.admissionType || 'REGULAR',
    gpa: round2(s.cumulativeGpa),
    previousGpa: round2(s.previousGpa),
    completedCredits: s.completedCredits,
    enrolledCredits: s.enrolledCredits,
    remainingCredits: s.remainingCredits,
    warnings: s.warningCount,
    consecutiveWarnings: s.consecutiveWarnings,
    risk: { level: s.riskLevel, levelAr: RISK_AR[s.riskLevel], score: s.riskDetails?.score, reasons: (s.riskReasons || []).slice(0, 5) },
    standing: s.academicStatus ? { status: s.academicStatus.status, note: ctx.lang === 'ar' ? s.academicStatus.messageAr : s.academicStatus.messageEn } : null,
    failedCourses: failed.slice(-8).map((r: any) => ({ code: r.courseCode, name: name(r), attempt: r.attempt, grade: r.grade })),
    currentCourses: current.map((r: any) => ({
      code: r.courseCode,
      name: name(r),
      attendancePercent: r.attendancePercentage,
      coursework: r.courseworkMark ?? null,
      final: r.finalMark ?? null,
    })),
    lastGrades: passed.slice(-6).map((r: any) => ({ code: r.courseCode, grade: r.grade, term: r.semesterName })),
    training: { hours: s.trainingHours, status: s.trainingStatus },
    planStatus: s.currentPlanStatus,
    registration: row
      ? { stage: row.stage, stageAr: STAGE_AR[row.stage], registered: row.registeredCourses, requested: row.requestedCourses, advisorNotes: row.advisorNotes || null }
      : null,
  };
}

// ---------------------------------------------------------------------------

export function toolsFor(role: UserRole): AssistantTool[] {
  return TOOLS.filter(t => t.roles === 'all' || t.roles.includes(role)).filter(t => {
    // the read-only role never gets tools that change data
    if (role === 'PROCESS_OFFICER' && t.kind === 'write') return false;
    // pages without a student list
    if (t.name === 'ui_open_student' && !studentPageFor(role)) return false;
    return true;
  });
}

export const toolByName = (role: UserRole, name: string) => toolsFor(role).find(t => t.name === name);

/** UI tools that need data before they can say what to show. */
export async function runUiTool(tool: AssistantTool, args: any, ctx: ToolContext): Promise<UiAction> {
  if (tool.name === 'ui_open_student') {
    const s = await resolveStudent(ctx, args.student);
    return { kind: 'open_student', studentId: s.id, name: plainName(ctx.lang === 'ar' ? s.nameAr : s.nameEn) };
  }
  if (tool.name === 'download_excel') {
    if (args.file === 'registration_followup') return { kind: 'download', file: 'registration_followup', stage: args.stage };
    const code = normCode(args.course_code);
    if (!code) throw new ToolError('course_code is required');
    if (args.file === 'course_roster') return { kind: 'download', file: 'course_roster', courseCode: code };
    if (args.file === 'attendance_report') {
      const sections = await ctx.api.get<any[]>('/attendance/sections');
      const sec = sections.find(s => s.offering.courseCode === code);
      if (!sec) throw new ToolError(L(ctx.lang, `لا تدرّس ${code}.`, `You do not teach ${code}.`), 404);
      return { kind: 'download', file: 'attendance_report', offeringId: sec.offering.id, courseCode: code };
    }
    throw new ToolError('Unknown file');
  }
  const action = tool.ui?.(args, ctx);
  if (!action) throw new ToolError('Nothing to show');
  return action;
}

export type { ProposedChange };
export { studentsInScope, resolveStudent, studentProfile, STAGE_AR, RISK_AR, studentPageFor };
