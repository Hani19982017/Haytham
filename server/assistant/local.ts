/**
 * The assistant without an AI service: understands the most common requests in
 * Egyptian or Modern Standard Arabic (and English) with simple rules, runs the
 * same tools, moves the same on-screen pointer and answers in فصحى.
 * Used when no AI key is set, or when the AI service fails (no internet, quota).
 */
import type { ToolContext } from './types.js';
import type { ToolExecutor } from './providers/provider.js';
import { normalizeArabic, firstNumber, courseCodes, nameTokens, plainName } from './arabic.js';
import { studentsInScope, STAGE_AR, RISK_AR, studentPageFor } from './tools.js';
import { pagesFor } from './pages.js';
import { toSpeech } from './prompt.js';

interface Answer {
  text: string;
  speech: string;
}

const STAFF = ['ACADEMIC_ADVISOR', 'ADMIN', 'DEPARTMENT_HEAD', 'PROCESS_OFFICER'];

/** Arabic counted noun: 1 → «إنذار واحد», 2 → «إنذاران», 3-10 → «3 إنذارات», 11+ → «12 إنذاراً». */
export function countAr(n: number, one: string, two: string, few: string, many: string): string {
  const k = Math.abs(Math.round(Number(n) || 0));
  if (k === 0) return `لا ${few}`;
  if (k === 1) return one;
  if (k === 2) return two;
  if (k % 100 >= 3 && k % 100 <= 10) return `${k} ${few}`;
  return `${k} ${many}`;
}

const fmt = (n: unknown) => (typeof n === 'number' ? (Math.round(n * 100) / 100).toFixed(2) : String(n ?? '—'));

/** Spoken numbers stay as digits; the voice reads them. Keep sentences short. */
const say = (text: string, speech?: string): Answer => ({ text, speech: speech || toSpeech(text) });

export async function localAnswer(message: string, ctx: ToolContext, exec: ToolExecutor): Promise<Answer> {
  const ar = ctx.lang === 'ar';
  const T = (a: string, e: string) => (ar ? a : e);
  const n = ` ${normalizeArabic(message)} `;
  const has = (...words: string[]) => words.some(w => n.includes(normalizeArabic(w)));
  const role = ctx.caller.role;
  const staff = STAFF.includes(role);
  const wantsExcel = has('اكسل', 'excel', 'شيت', 'نزل', 'نزلي', 'تنزيل', 'حمل', 'download');
  const num = firstNumber(message);
  const codes = courseCodes(message);

  // ---------------------------------------------------------------- greetings / help
  if (n.trim().length < 2 || has('مرحبا', 'اهلا', 'السلام', 'ازيك', 'hello', 'hi ') && n.trim().split(' ').length <= 3) {
    return say(helpText(ctx), T(`أهلاً بك، أنا سمارت أدفايزر، مساعدك الذكي. اطلب ما تريد بالكتابة أو بصوتك.`, `Hello, I am Smart Advisor, your assistant. Ask me anything.`));
  }
  if (has('تقدر تعمل', 'تعمل ايه', 'بتعمل ايه', 'مساعده', 'ساعدني', 'help', 'what can you')) {
    return say(helpText(ctx), T('هذه أمثلة لما أستطيع فعله لك، اختر أي واحد أو اطلب بطريقتك.', 'Here is what I can do for you.'));
  }

  // ---------------------------------------------------------------- open a page by name
  const verbsOpen = has('افتح', 'افتحلي', 'روح', 'وديني', 'خدني', 'انتقل', 'اذهب', 'open', 'go to', 'صفحه');
  if (verbsOpen) {
    const page = pageInMessage(n, ctx);
    if (page) {
      await exec('ui_open_page', { page: page.id });
      return say(T(`فتحتُ لك صفحة **${page.ar}**: ${pageAbout(page.id, ctx)}`, `Opened **${page.en}**.`), T(`تفضل، هذه صفحة ${page.ar}.`, `Here is the ${page.en} page.`));
    }
  }

  // ---------------------------------------------------------------- bylaw questions
  if (has('لائحه', 'اللائحه', 'يتفصل', 'الفصل من', 'فصل الطالب', 'حد الغياب', 'نسبه الغياب', 'اعمال السنه', 'bylaw', 'dismiss')) {
    const rules = (await exec('get_bylaw_rules', {})) as any[];
    if (Array.isArray(rules)) {
      const v = (key: string) => rules.find(r => r.key === key)?.value;
      const lines = ar
        ? [
            v('DISMISSAL_CONSECUTIVE_WARNINGS') !== undefined && `- يُفصل الطالب عند **${v('DISMISSAL_CONSECUTIVE_WARNINGS')}** إنذارات متتالية أو **${v('DISMISSAL_TOTAL_WARNINGS')}** إنذارات منفصلة (يُحتسب إنذار واحد في الفصل كحد أقصى).`,
            v('MIN_GRADUATION_GPA') !== undefined && `- يُنذر الطالب إذا قلّ معدله التراكمي عن **${v('MIN_GRADUATION_GPA')}**، وهو أيضاً الحد الأدنى للتخرج.`,
            v('MAX_ABSENCE_PERCENT') !== undefined && `- الحد الأقصى للغياب **${v('MAX_ABSENCE_PERCENT')}%** من لقاءات المقرر، وبعده يُحرم من الامتحان.`,
            v('COURSEWORK_MAX_MARK') !== undefined && `- درجة المقرر: أعمال السنة من **${v('COURSEWORK_MAX_MARK')}** والنهائي من **${v('FINAL_EXAM_MAX_MARK')}**.`,
            v('MAX_CREDITS_WARNING_GPA') !== undefined && `- العبء الفصلي: ${v('MAX_CREDITS_CRITICAL_GPA')} ساعة لمعدل أقل من 1، و${v('MAX_CREDITS_WARNING_GPA')} تحت الإنذار، و${v('MAX_CREDITS_NORMAL_GPA')} للمعدل من 2 إلى 2.99، و${v('MAX_CREDITS_HIGH_GPA')} للمعدل 3 فأعلى.`,
            v('TOTAL_DEGREE_CREDITS') !== undefined && `- ساعات التخرج **${v('TOTAL_DEGREE_CREDITS')}** ساعة، والتدريب الصيفي **${v('TRAINING_REQUIRED_HOURS')}** ساعة.`,
          ].filter(Boolean)
        : rules.slice(0, 10).map(r => `- ${r.title}: **${r.value}**`);
      const text = lines.length ? `${T('أهم قواعد اللائحة المطبقة الآن:', 'Key bylaw rules now:')}\n${lines.join('\n')}` : rules.slice(0, 8).map(r => `- ${r.title}: **${r.value}**`).join('\n');
      const dc = v('DISMISSAL_CONSECUTIVE_WARNINGS');
      return say(
        text,
        dc !== undefined && has('يتفصل', 'الفصل', 'فصل', 'dismiss')
          ? T(`يُفصل الطالب حسب اللائحة عند ${dc} إنذارات متتالية أو ${v('DISMISSAL_TOTAL_WARNINGS')} إنذارات منفصلة، والإنذار يكون عندما يقل المعدل التراكمي عن ${v('MIN_GRADUATION_GPA')}.`, `Dismissal at ${dc} consecutive or ${v('DISMISSAL_TOTAL_WARNINGS')} separate warnings.`)
          : T('هذه أهم قواعد اللائحة المطبقة الآن في النظام.', 'These are the key bylaw rules now.')
      );
    }
  }

  // ---------------------------------------------------------------- notifications
  if (has('اشعار', 'اشعارات', 'تنبيهاتي', 'notification')) {
    const r: any = await exec('get_my_notifications', {});
    if (r?.latest) {
      const text = `${T(`لديك **${r.unread}** إشعارات غير مقروءة. أحدثها:`, `You have **${r.unread}** unread. Latest:`)}\n${r.latest.slice(0, 5).map((x: any) => `- **${x.title}**: ${x.message}`).join('\n')}`;
      return say(text, T(`لديك ${r.unread} إشعارات غير مقروءة، وعرضتُ لك أحدثها.`, `You have ${r.unread} unread notifications.`));
    }
  }

  // ================================================================ student
  if (role === 'STUDENT') {
    if (has('ابعت', 'ارسل', 'ابعتلي', 'send') && has('جدول', 'المرشد', 'schedule')) {
      const r: any = await exec('send_recommended_schedule_to_advisor', {});
      if (r?.error) return say(r.error);
      return say(T('جهّزتُ جدولك المقترح من أفضل المقررات المتاحة بلا تعارض. راجعه في البطاقة واضغط «تأكيد» لإرساله إلى المرشد.', 'Your recommended schedule is ready. Press Confirm to send it.'), T('جهّزتُ جدولك المقترح. راجعه ثم اضغط تأكيد لإرساله إلى المرشد.', 'Your schedule is ready; confirm to send it.'));
    }
    if (has('اعتمد', 'طبق', 'اختار', 'adopt') && has('خطه', 'plan')) {
      const strategy = has('متوازن', 'balanced') ? 'Balanced' : has('سريع', 'مكثف', 'هجوم', 'aggressive') ? 'Aggressive' : 'Conservative';
      const r: any = await exec('adopt_gpa_plan', { strategy });
      if (r?.error) return say(r.error);
      return say(T('جهّزتُ اعتماد الخطة. اضغط «تأكيد» لتصبح مقرراتها مسودة تسجيلك.', 'Press Confirm to adopt the plan.'));
    }
    if (has('ارفع', 'رفع', 'تحسين', 'احسن', 'اعلي', 'raise', 'improve') && has('معدل', 'gpa')) {
      const plans = (await exec('get_my_gpa_plans', {})) as any[];
      await exec('ui_open_page', { page: 'student-gpa-plan' });
      if (Array.isArray(plans) && plans.length) {
        const best = plans.find(p => p.strategy === 'Balanced') || plans[0];
        const bestName = String(best.title).replace(/^الخطة\s*/, '').replace(/\s*\(.*?\)\s*$/, '');
        const text = [
          T('حسبتُ لك ثلاث خطط لرفع معدلك:', 'Three plans to lift your GPA:'),
          ...plans.map(p => `- **${p.title}**: ${T('المعدل المتوقع', 'projected')} **${fmt(p.projectedGpa)}** ${T('خلال', 'in')} ${p.terms} ${T('فصل', 'term(s)')} — ${p.courses.slice(0, 3).join('، ')}`),
          T(`أنصحك بخطة **${best.title}** لأنها توازن بين الجهد والنتيجة. فتحتُ لك صفحة «تحسين المعدل».`, `I suggest **${best.title}**.`),
        ].join('\n');
        return say(text, T(`أنصحك بالخطة ${bestName}، فهي ترفع معدلك المتوقع إلى ${fmt(best.projectedGpa)}. فتحتُ لك صفحة تحسين المعدل للتفاصيل.`, `I suggest the ${best.title} plan.`));
      }
    }
    if (has('غياب', 'غبت', 'حضور', 'attendance', 'absen')) {
      const list = (await exec('get_my_attendance', {})) as any[];
      await exec('ui_open_page', { page: 'student-attendance' });
      if (Array.isArray(list)) {
        const risky = list.filter(c => c.standing !== 'GOOD' && c.standing !== 'OK');
        const text = [
          T('غيابك في مقررات هذا الفصل:', 'Your absences this term:'),
          ...list.map(c => `- **${c.code}** ${c.name}: ${T('غبتَ', 'absent')} ${c.absent} ${T('من', 'of')} ${c.allowed} ${T('مسموح', 'allowed')}، ${c.remaining > 0 ? `${T('المتبقي', 'left')} **${c.remaining}**` : `**${T('تجاوزتَ الحد', 'over the limit')}**`}`),
        ].join('\n');
        const worst = [...list].sort((a, b) => a.remaining - b.remaining)[0];
        const spoken = !worst
          ? undefined
          : worst.remaining <= 0
            ? T(`تجاوزتَ حد الغياب المسموح في مقرر ${worst.name}، راجع أستاذ المقرر والمرشد فوراً.`, `You are over the absence limit in ${worst.name}.`)
            : T(`أقل رصيد غياب متبقٍ لك في مقرر ${worst.name}: ${countAr(worst.remaining, 'غياب واحد', 'غيابان', 'غيابات', 'غياباً')} فقط.${risky.length ? ' انتبه لحضورك.' : ''}`, `Fewest absences left in ${worst.name}: ${worst.remaining}.`);
        return say(text, spoken);
      }
    }
    if (has('اسجل', 'اخد ايه', 'مواد', 'مقررات', 'التوصيات', 'انسب', 'recommend', 'courses')) {
      const recs = (await exec('get_my_course_recommendations', {})) as any[];
      await exec('ui_open_page', { page: 'student-recommendations' });
      if (Array.isArray(recs) && recs.length) {
        const text = [
          T('أنسب المقررات لك هذا الفصل بالترتيب:', 'Best courses for you this term:'),
          ...recs.slice(0, 6).map((r, i) => `${i + 1}. **${r.code}** ${r.name} (${r.credits} ${T('ساعات', 'cr')})${r.retake ? T(' — إعادة لرفع المعدل', ' — retake') : ''}${r.why?.[0] ? ` — ${r.why[0]}` : ''}`),
          T('يمكنني تجهيز جدولك منها وإرساله للمرشد؛ قل: «ابعت جدولي للمرشد».', 'Say "send my schedule to my advisor" to send it.'),
        ].join('\n');
        return say(text, T(`أنصحك بالبدء بمقرر ${recs[0].name}${recs[1] ? ` ثم ${recs[1].name}` : ''}. فتحتُ لك صفحة التوصيات.`, `Start with ${recs[0].name}.`));
      }
    }
    if (has('اتخرج', 'التخرج', 'خطه', 'graduat')) {
      const plan: any = await exec('get_my_study_plan', {});
      await exec('ui_open_page', { page: 'student-study-plan' });
      if (plan?.terms) {
        const text = [`${T('تخرجك المتوقع', 'Expected graduation')}: **${plan.expectedGraduation}**`, ...plan.terms.slice(0, 4).map((t: any) => `- ${t.term}: ${t.courses.join('، ')}`)].join('\n');
        return say(text, T(`تخرجك المتوقع في ${plan.expectedGraduation} إذا سرتَ على الخطة.`, `Expected graduation: ${plan.expectedGraduation}.`));
      }
    }
    if (has('طلب التسجيل', 'اتعتمد', 'جدولي', 'حاله التسجيل', 'registration status')) {
      const r: any = await exec('get_my_registration_status', {});
      await exec('ui_open_page', { page: 'student-registration' });
      if (r?.status) {
        const st: Record<string, string> = { NONE: 'لم تبدأ التسجيل بعد', DRAFT: 'مسودة لم تُرسل', PENDING: 'مرسل وينتظر المرشد', APPROVED: 'معتمد ومسجل', CHANGES_REQUESTED: 'أعاده المرشد للتعديل' };
        const text = `${T('حالة تسجيلك', 'Status')}: **${st[r.status] || r.status}**${r.courses?.length ? `\n- ${T('المقررات', 'Courses')}: ${r.courses.join('، ')}` : ''}${r.advisorNotes ? `\n- ${T('ملاحظة المرشد', 'Advisor note')}: ${r.advisorNotes}` : ''}`;
        return say(text);
      }
    }
    if (has('معدلي', 'معدل', 'ساعاتي', 'انذار', 'وضعي', 'حالتي', 'سجلي', 'my gpa', 'standing')) {
      const p: any = await exec('get_my_academic_summary', {});
      await exec('ui_open_page', { page: 'student-dashboard' });
      if (p?.gpa !== undefined) return say(profileText(p, ctx, true), profileSpeech(p, ctx, true));
    }
  }

  // ================================================================ advising and faculty
  if (staff) {
    // --- changes first
    if (has('اعتمد', 'وافق', 'اقبل', 'approve') && !has('تدريب')) {
      const who = await nameInMessage(n, ctx);
      if (who.length === 1) {
        const r: any = await exec('decide_registration_request', { student: who[0], decision: 'APPROVE' });
        await exec('ui_open_page', { page: role === 'ADMIN' ? 'advisor-plans' : 'advisor-plans' });
        if (r?.error) return say(r.error);
        return say(T(`جهّزتُ اعتماد جدول **${who[0]}**. راجع المقررات في البطاقة واضغط «تأكيد».`, `Approval for **${who[0]}** is ready; press Confirm.`), T(`جهّزتُ اعتماد جدول ${who[0]}، اضغط تأكيد للتنفيذ.`, 'Ready; press Confirm.'));
      }
      if (who.length > 1) return say(T(`أي طالب تقصد؟ ${who.join('، ')}`, `Which student? ${who.join(', ')}`));
    }
    if (has('رجع', 'ارجع', 'اعيد', 'للتعديل', 'return') && has('جدول', 'طلب')) {
      const who = await nameInMessage(n, ctx);
      if (who.length === 1) {
        const note = message.split(/[:：]/)[1]?.trim() || T('يرجى مراجعة الجدول مع المرشد وتعديله.', 'Please review the schedule with your advisor.');
        const r: any = await exec('decide_registration_request', { student: who[0], decision: 'REQUEST_CHANGES', note });
        if (r?.error) return say(r.error);
        return say(T(`جهّزتُ إعادة جدول **${who[0]}** للتعديل مع الملاحظة: «${note}». اضغط «تأكيد».`, 'Ready; press Confirm.'));
      }
    }
    if (has('ابعت', 'ارسل', 'بلغ', 'نبه', 'send', 'message') && has('رساله', 'اشعار', 'تنبيه', 'للطلاب', 'الطلاب', 'message')) {
      if (role === 'PROCESS_OFFICER') return say(T('مسؤول شؤون الطلاب صلاحيته اطلاع فقط؛ إرسال الرسائل للطلاب من صلاحيات المرشد ورئيس القسم.', 'Student affairs is read-only; advisors and the department head message students.'));
      const text = (message.split(/[:：]/).slice(1).join(':').trim() || message.replace(/.*?(ان|إن|انهم|إنهم)\s/, '').trim()).slice(0, 500);
      const args: any = { title: T('رسالة من المرشد الأكاديمي', 'Message from your advisor'), message: text || message };
      if (has('ما سجل', 'ماسجل', 'مسجلش', 'لم يسجل', 'not registered')) args.registration_stage = 'NOT_STARTED';
      else if (has('خطر', 'متعثر', 'risk')) args.risk_levels = ['CRITICAL', 'HIGH'];
      else if (has('معدل', 'gpa')) args.max_gpa = num && num <= 4 ? num : 2;
      else {
        const who = await nameInMessage(n, ctx);
        if (who.length) args.students = who;
      }
      const r: any = await exec('send_message_to_students', args);
      if (r?.error) return say(r.error);
      return say(T(`جهّزتُ الرسالة: ${r.summary || ''}. راجع المستلمين والنص في البطاقة واضغط «تأكيد».`, 'The message is ready; press Confirm.'), T('جهّزتُ الرسالة. راجع المستلمين ثم اضغط تأكيد للإرسال.', 'Ready; press Confirm to send.'));
    }
    if (has('سجل', 'سجلي له', 'تسجيل', 'register') && codes.length && (role === 'ACADEMIC_ADVISOR' || role === 'ADMIN')) {
      const who = await nameInMessage(n, ctx);
      if (who.length === 1) {
        const reason = message.split(/(?:بسبب|لان|لأن|because)/)[1]?.trim();
        const r: any = await exec('register_courses_for_student', { student: who[0], course_codes: codes, ...(reason ? { exception_reason: reason } : {}) });
        if (r?.error) return say(r.error);
        return say(T(`جهّزتُ تسجيل ${codes.join('، ')} للطالب **${who[0]}**. راجع الشعب واضغط «تأكيد».`, 'Ready; press Confirm.'));
      }
    }

    // --- statistics
    if ((role === 'DEPARTMENT_HEAD' || role === 'ADMIN' || role === 'PROCESS_OFFICER') && has('احصائ', 'احصاء', 'مؤشرات', 'القسم', 'رسوب', 'بؤر', 'stats', 'statistic', 'analytics', 'indicator', 'department')) {
      const d: any = await exec('get_department_stats', {});
      await exec('ui_open_page', { page: 'head-analytics' });
      if (d?.totalStudents !== undefined) {
        const text = [
          `${T('عدد الطلاب', 'Students')}: **${d.totalStudents}**`,
          `${T('حالات الخطر', 'Risk')}: ${T('حرجة', 'critical')} **${d.risk.critical}**، ${T('مرتفعة', 'high')} **${d.risk.high}**، ${T('متوسطة', 'medium')} ${d.risk.medium}، ${T('منخفضة', 'low')} ${d.risk.low}`,
          `${T('معدلهم أقل من 2', 'GPA below 2')}: **${d.risk.below2Gpa}**`,
          `${T('أعلى المقررات رسوباً', 'Most failed')}: ${d.failureHotspots.slice(0, 3).map((h: any) => `${h.code} (${h.failures})`).join('، ')}`,
          `${T('أكثر الشعب امتلاءً', 'Fullest sections')}: ${d.fullestSections.slice(0, 3).map((s: any) => `${s.code} ${s.pressurePct}%`).join('، ')}`,
        ].join('\n');
        return say(text, T(`في القسم ${d.totalStudents} طالباً، منهم ${d.risk.critical + d.risk.high} في خطر مرتفع أو حرج، و${d.risk.below2Gpa} معدلهم أقل من اثنين.`, `${d.totalStudents} students; ${d.risk.critical + d.risk.high} at high risk.`));
      }
    }

    // --- registration follow-up
    if (has('ما سجل', 'ماسجل', 'مسجلش', 'مسجلوش', 'لم يسجل', 'متابعه التسجيل', 'مين سجل', 'سجلوا', 'not registered', 'follow')) {
      const stage = has('منتظر', 'مستني', 'بانتظار', 'pending') ? 'PENDING' : has('اتعاد', 'للتعديل', 'returned') ? 'CHANGES_REQUESTED' : 'NOT_STARTED';
      const r: any = await exec('get_registration_followup', { stage });
      const page = role === 'ADMIN' ? 'admin-registration' : role === 'PROCESS_OFFICER' ? 'process-registration' : role === 'ACADEMIC_ADVISOR' ? 'advisor-registration' : null;
      if (page) {
        await exec('ui_open_page', { page });
        const tile: Record<string, [string, string]> = { NOT_STARTED: ['لم يسجّل بعد', 'Not registered yet'], PENDING: ['بانتظار اعتماد المرشد', 'Waiting for the advisor'], CHANGES_REQUESTED: ['أُعيد للتعديل', 'Sent back for changes'] };
        await exec('ui_click', { target: T(tile[stage][0], tile[stage][1]) });
      }
      if (wantsExcel) await exec('download_excel', { file: 'registration_followup', stage });
      if (r?.counts) {
        const text = [
          `${T('متابعة التسجيل', 'Registration')} — ${r.term}:`,
          `- ${STAGE_AR.REGISTERED}: **${r.counts.REGISTERED}**، ${STAGE_AR.PENDING}: **${r.counts.PENDING}**، ${STAGE_AR.NOT_STARTED}: **${r.counts.NOT_STARTED}**، ${STAGE_AR.CHANGES_REQUESTED}: ${r.counts.CHANGES_REQUESTED}، ${STAGE_AR.DRAFT}: ${r.counts.DRAFT}`,
          r.students.length ? `${T(`الطلاب (${STAGE_AR[stage]})`, 'Students')}: ${r.students.slice(0, 15).map((s: any) => s.name).join('، ')}${r.totalInList > 15 ? T(` و${r.totalInList - 15} آخرون`, ` and ${r.totalInList - 15} more`) : ''}` : T('لا يوجد طلاب في هذه المرحلة.', 'Nobody in this stage.'),
          wantsExcel ? T('ونزّلتُ لك ملف Excel بهم.', 'The Excel file is downloading.') : T('أستطيع تنزيلهم في ملف Excel أو إرسال تنبيه لهم.', 'I can download them to Excel or message them.'),
        ].join('\n');
        return say(text, T(`${r.counts[stage]} من طلابك ${stage === 'NOT_STARTED' ? 'لم يبدؤوا التسجيل بعد' : STAGE_AR[stage]}.${wantsExcel ? ' ونزّلتُ لك ملف إكسل بأسمائهم.' : ' هل أرسل لهم تنبيهاً؟'}`, `${r.counts[stage]} students.`));
      }
    }

    // --- pending requests
    if ((role === 'ACADEMIC_ADVISOR' || role === 'ADMIN') && has('طلبات', 'الاعتمادات', 'معلق', 'مستني', 'منتظر', 'pending', 'requests')) {
      const list = (await exec('list_registration_requests', {})) as any[];
      await exec('ui_open_page', { page: 'advisor-plans' });
      if (Array.isArray(list)) {
        const text = list.length
          ? [T(`طلبات التسجيل التي تنتظر قرارك (**${list.length}**):`, `${list.length} requests wait:`), ...list.slice(0, 10).map(r => `- **${r.student}** (${fmt(r.gpa)}): ${r.courses.join('، ')} — ${r.credits} ${T('ساعة', 'cr')}${r.problems.length ? ` ⚠ ${r.problems[0]}` : ''}`)].join('\n')
          : T('لا توجد طلبات تسجيل تنتظر قرارك الآن.', 'No pending requests.');
        return say(text, list.length ? T(`عندك ${countAr(list.length, 'طلب واحد', 'طلبان', 'طلبات', 'طلباً')} ينتظر قرارك. قل مثلاً: اعتمد طلب ${list[0].student}.`, `${list.length} requests wait.`) : undefined);
      }
    }

    // --- training reviews
    if ((role === 'ACADEMIC_ADVISOR' || role === 'ADMIN') && has('تدريب', 'training')) {
      const list = (await exec('list_training_reviews', {})) as any[];
      if (Array.isArray(list)) {
        return say(list.length ? [T(`طلبات التدريب الصيفي المعلّقة (${list.length}):`, 'Pending training:'), ...list.slice(0, 10).map(t => `- **${t.student}**: ${t.company} — ${t.hours} ${T('ساعة', 'h')}`)].join('\n') : T('لا توجد طلبات تدريب معلّقة.', 'No pending training.'));
      }
    }

    // --- at risk / GPA filters
    const lowGpa = has('اقل من', 'تحت', 'اصغر من', 'واقع', 'below', 'under');
    if (has('خطر', 'متعثر', 'حرج', 'خطيره', 'at risk', 'risk') || (has('معدل', 'gpa') && lowGpa) || has('انذارات', 'انذار')) {
      const args: any = { limit: 20 };
      if (has('خطر', 'متعثر', 'حرج', 'risk')) args.risk_levels = has('حرج', 'critical') ? ['CRITICAL'] : ['CRITICAL', 'HIGH'];
      if (has('معدل', 'gpa') && lowGpa) args.max_gpa = num && num <= 4 ? num : 2;
      if (has('انذار') && num && num < 10 && !args.max_gpa) args.min_warnings = num;
      const r: any = await exec('find_students', args);
      const page = role === 'ACADEMIC_ADVISOR' ? 'advisor-dashboard' : role === 'ADMIN' ? 'advisor-dashboard' : role === 'PROCESS_OFFICER' ? 'process-records' : 'head-analytics';
      await exec('ui_open_page', { page });
      if (page === 'advisor-dashboard') {
        if (args.max_gpa === 2) await exec('ui_click', { target: T('تحت معدل 2.00', 'Below 2.00 GPA') });
        else if (args.risk_levels?.length === 1) await exec('ui_click', { target: T('خطر حرج', 'Critical risk') });
      }
      if (r?.students) {
        const head = args.max_gpa
          ? T(`الطلاب الذين معدلهم أقل من ${args.max_gpa}`, `Students with GPA below ${args.max_gpa}`)
          : args.min_warnings
            ? T(`الطلاب الذين لديهم ${args.min_warnings} إنذارات فأكثر`, `Students with ${args.min_warnings}+ warnings`)
            : T('الطلاب المعرضون للخطر', 'Students at risk');
        const text = r.total
          ? [`${head}: **${r.total}**`, ...r.students.slice(0, 12).map((s: any) => `- **${s.name}** (${s.code}) — ${T('المعدل', 'GPA')} ${fmt(s.gpa)}، ${T('إنذارات', 'warnings')} ${s.warnings}، ${T('الخطر', 'risk')} ${ar ? RISK_AR[s.risk] : s.risk}`), r.total > 12 ? T(`… و${r.total - 12} آخرون.`, `… and ${r.total - 12} more.`) : '', T('قل اسم أي طالب لأعرض لك ظروفه بالتفصيل.', 'Say a name to see the details.')].filter(Boolean).join('\n')
          : T('لا يوجد طلاب يطابقون هذا الشرط.', 'No students match.');
        return say(text, r.total ? T(`${head}: ${r.total}، أشدهم ${r.students[0].name} بمعدل ${fmt(r.students[0].gpa)}. فتحتُ لك القائمة.`, `${r.total} students; the most urgent is ${r.students[0].name}.`) : undefined);
      }
    }

    // --- one student's circumstances
    const who = await nameInMessage(n, ctx);
    if (who.length === 1) {
      const p: any = await exec('get_student_profile', { student: who[0] });
      if (studentPageFor(role)) await exec('ui_open_student', { student: who[0] });
      if (p?.gpa !== undefined) return say(profileText(p, ctx, false), profileSpeech(p, ctx, false));
      if (p?.error) return say(p.error);
    } else if (who.length > 1) {
      return say(T(`وجدتُ أكثر من طالب بهذا الاسم: ${who.join('، ')}. أيهم تقصد؟`, `Several match: ${who.join(', ')}. Which one?`));
    }
  }

  // ================================================================ teaching
  if (role === 'INSTRUCTOR' || role === 'TEACHING_ASSISTANT' || role === 'ADMIN') {
    if (role !== 'TEACHING_ASSISTANT' && has('ارصد', 'رصد', 'حط', 'اكتب') && has('درج', 'اعمال', 'نهائي', 'grade', 'mark') && codes.length) {
      const nums = (normalizeArabic(message).match(/\d+(?:\.\d+)?/g) || []).map(Number).filter(x => x <= 60 && !codes.some(c => c.endsWith(String(x))));
      const name = await courseStudentName(n, codes[0], exec);
      if (name && nums.length >= 2) {
        const r: any = await exec('save_student_grade', { course_code: codes[0], student: name, coursework: nums[0], final: nums[1] });
        if (r?.error) return say(r.error);
        return say(T(`جهّزتُ رصد درجات **${name}** في ${codes[0]}: أعمال السنة ${nums[0]} والنهائي ${nums[1]}. اضغط «تأكيد».`, 'Ready; press Confirm.'));
      }
    }
    if (has('غياب', 'حضور', 'attendance') && codes.length) {
      const r: any = await exec('get_attendance_report', { course_code: codes[0] });
      await exec('ui_open_page', { page: role === 'TEACHING_ASSISTANT' ? 'ta-attendance' : 'instructor-attendance' });
      if (r?.error) return say(r.error);
      if (wantsExcel) await exec('download_excel', { file: 'attendance_report', course_code: codes[0] });
      if (r?.students) {
        const risky = r.students.filter((s: any) => s.standing !== 'GOOD' && s.standing !== 'OK');
        return say(
          [`${T('تقرير غياب', 'Absences')} ${codes[0]} — ${r.sessions} ${T('لقاء', 'sessions')}:`, ...(risky.length ? risky.slice(0, 10).map((s: any) => `- **${s.name}**: ${s.absent}/${s.allowed}`) : [T('- لا يوجد طلاب قريبون من الحرمان.', '- Nobody near deprivation.')])].join('\n'),
          T(`${risky.length} طالباً في ${codes[0]} قريبون من حد الغياب أو تجاوزوه.`, `${risky.length} students near the limit.`)
        );
      }
    }
    if (has('شعب', 'شعبي', 'سكاشن', 'مقرراتي', 'موادي', 'sections', 'my courses') || (has('حضور', 'غياب') && !codes.length)) {
      const list = (await exec('list_my_sections', {})) as any[];
      if (Array.isArray(list)) {
        await exec('ui_open_page', { page: role === 'TEACHING_ASSISTANT' ? 'ta-attendance' : 'instructor-attendance' });
        return say(
          [T('شُعبك هذا الفصل:', 'Your sections:'), ...list.map(s => `- **${s.code}** ${s.name} (${s.section || ''}): ${s.students} ${T('طالب، متوسط الحضور', 'students, attendance')} ${s.avgAttendance}%${s.atRisk ? T(`، قريبون من الحرمان ${s.atRisk}`, `, at risk ${s.atRisk}`) : ''}`)].join('\n'),
          T(`لديك ${list.length} شعب هذا الفصل.`, `You have ${list.length} sections.`)
        );
      }
    }
  }

  // ================================================================ admin
  if (role === 'ADMIN' && has('سعه', 'مقاعد', 'capacity') && codes.length && num) {
    const cap = (normalizeArabic(message).match(/\d+/g) || []).map(Number).filter(x => !codes.some(c => c.endsWith(String(x)))).pop();
    if (cap) {
      const r: any = await exec('update_section_capacity', { course_code: codes[0], capacity: cap });
      if (r?.error) return say(r.error);
      return say(T(`جهّزتُ تعديل سعة ${codes[0]} إلى ${cap} مقعداً. اضغط «تأكيد».`, 'Ready; press Confirm.'));
    }
  }

  // ---------------------------------------------------------------- open a page (without a verb)
  const page = pageInMessage(n, ctx);
  if (page) {
    await exec('ui_open_page', { page: page.id });
    return say(T(`هذه صفحة **${page.ar}**: ${pageAbout(page.id, ctx)}`, `This is **${page.en}**.`));
  }

  return say(
    `${T('لم أفهم الطلب جيداً في الوضع الحالي. جرّب صيغة مثل:', 'I did not catch that. Try for example:')}\n${examples(ctx).map(e => `- ${e}`).join('\n')}`,
    T('لم أفهم الطلب جيداً. جرّب أحد الأمثلة الظاهرة أمامك.', 'I did not catch that; try one of the examples.')
  );
}

// ---------------------------------------------------------------------------

function pageInMessage(n: string, ctx: ToolContext) {
  const pages = pagesFor(ctx.caller.role);
  let best: (typeof pages)[number] | undefined;
  let bestLen = 0;
  for (const p of pages) {
    for (const label of [p.ar, p.en]) {
      const l = normalizeArabic(label).replace(/\?/g, '');
      if (l.length >= 3 && n.includes(` ${l}`) && l.length > bestLen) {
        best = p;
        bestLen = l.length;
      }
    }
  }
  return best;
}

function pageAbout(id: string, ctx: ToolContext): string {
  const p = pagesFor(ctx.caller.role).find(x => x.id === id);
  const AR: Record<string, string> = {
    'advisor-dashboard': 'الطلاب مرتبون حسب درجة الخطر، مع البحث والفلاتر.',
    'advisor-plans': 'الطلبات التي تنتظر قرارك.',
    'advisor-registration': 'من سجّل ومن لم يسجّل بعد، مع تنزيل Excel.',
    'advisor-students': 'كل طلابك وسجلاتهم.',
  };
  return ctx.lang === 'ar' ? AR[id] || '' : p?.about || '';
}

/** Students named in the message (display names), using first names. */
async function nameInMessage(n: string, ctx: ToolContext): Promise<string[]> {
  let students: any[] = [];
  try {
    students = await studentsInScope(ctx);
  } catch {
    return [];
  }
  const words = new Set(n.trim().split(' '));
  const codeHit = students.find(s => words.has(normalizeArabic(s.studentCode)));
  if (codeHit) return [plainName(codeHit.nameAr)];
  let best = 0;
  let found: any[] = [];
  for (const s of students) {
    for (const name of [s.nameAr, s.nameEn]) {
      const toks = nameTokens(plainName(name));
      if (!toks.length || !words.has(toks[0])) continue;
      let score = 1;
      for (const t of toks.slice(1)) if (n.includes(` ${t}`)) score += 1;
      if (score > best) {
        best = score;
        found = [s];
      } else if (score === best && !found.includes(s)) found.push(s);
    }
  }
  return found.slice(0, 6).map(s => plainName(ctx.lang === 'ar' ? s.nameAr : s.nameEn));
}

async function courseStudentName(n: string, code: string, exec: ToolExecutor): Promise<string | null> {
  const list = (await exec('get_course_students', { course_code: code })) as any[];
  if (!Array.isArray(list)) return null;
  const words = new Set(n.trim().split(' '));
  const hits = list.filter(s => words.has(nameTokens(s.name)[0]));
  if (hits.length === 1) return hits[0].name;
  const better = hits.filter(s => nameTokens(s.name).slice(1).some(t => n.includes(` ${t}`)));
  return better.length === 1 ? better[0].name : null;
}

function profileText(p: any, ctx: ToolContext, self: boolean): string {
  const ar = ctx.lang === 'ar';
  const T = (a: string, e: string) => (ar ? a : e);
  const lines = [
    self ? T(`**وضعك الأكاديمي الآن**`, '**Your standing now**') : `**${p.name}** (${p.code}) — ${T('المستوى', 'level')} ${p.level}`,
    `- ${T('المعدل التراكمي', 'GPA')}: **${fmt(p.gpa)}** (${T('السابق', 'previous')} ${fmt(p.previousGpa)})`,
    `- ${T('الساعات المنجزة', 'Credits done')}: ${p.completedCredits}، ${T('المتبقية', 'left')}: ${p.remainingCredits}`,
    `- ${T('الإنذارات', 'Warnings')}: ${p.warnings} (${T('متتالية', 'consecutive')} ${p.consecutiveWarnings})`,
    `- ${T('درجة الخطر', 'Risk')}: **${ar ? p.risk.levelAr : p.risk.level}**${p.risk.reasons?.length ? ` — ${p.risk.reasons.slice(0, 2).join('؛ ')}` : ''}`,
  ];
  if (p.standing?.note) lines.push(`- ${p.standing.note}`);
  if (p.failedCourses?.length) lines.push(`- ${T('مقررات راسب فيها', 'Failed')}: ${p.failedCourses.map((c: any) => c.code).join('، ')}`);
  if (p.currentCourses?.length)
    lines.push(`- ${T('مقررات الفصل', 'This term')}: ${p.currentCourses.map((c: any) => `${c.code}${typeof c.attendancePercent === 'number' ? ` (${T('حضور', 'att.')} ${c.attendancePercent}%)` : ''}`).join('، ')}`);
  if (p.registration) lines.push(`- ${T('التسجيل', 'Registration')}: ${p.registration.stageAr || p.registration.stage}`);
  const tips: string[] = [];
  if (p.failedCourses?.length) tips.push(T(`إعادة ${p.failedCourses[0].code} أولاً لرفع المعدل.`, `Retake ${p.failedCourses[0].code} first.`));
  if (p.gpa < 2) tips.push(T('تقليل العبء هذا الفصل والتركيز على رفع المعدل فوق 2.00.', 'Lighter load; lift the GPA above 2.00.'));
  if (p.consecutiveWarnings >= 2) tips.push(T('جلسة إرشاد عاجلة لأنه قريب من حد الفصل.', 'Urgent advising: close to dismissal.'));
  const lowAtt = (p.currentCourses || []).filter((c: any) => typeof c.attendancePercent === 'number' && c.attendancePercent < 80);
  if (lowAtt.length) tips.push(T(`متابعة الحضور في ${lowAtt.map((c: any) => c.code).join('، ')}.`, `Watch attendance in ${lowAtt.map((c: any) => c.code).join(', ')}.`));
  if (tips.length) lines.push(`\n**${T('التوصيات', 'Recommendations')}**`, ...tips.map((t, i) => `${i + 1}. ${t}`));
  return lines.join('\n');
}

function profileSpeech(p: any, ctx: ToolContext, self: boolean): string {
  if (ctx.lang !== 'ar') return `${self ? 'Your' : `${p.name}'s`} GPA is ${fmt(p.gpa)} with ${p.warnings} warnings; risk is ${p.risk.level}.`;
  const who = self ? 'معدلك التراكمي' : `معدل ${p.name} التراكمي`;
  const risk = p.risk.levelAr ? `، ودرجة الخطر ${p.risk.levelAr}` : '';
  const fail = p.failedCourses?.length ? `، وأنصح بإعادة ${p.failedCourses[0].name || p.failedCourses[0].code} أولاً` : '';
  return `${who} ${fmt(p.gpa)}، ${self ? 'ولديك' : 'ولديه'} ${countAr(p.warnings, 'إنذار واحد', 'إنذاران', 'إنذارات', 'إنذاراً')}${risk}${fail}.`;
}

function helpText(ctx: ToolContext): string {
  const ar = ctx.lang === 'ar';
  return `${ar ? 'أنا **Smart Advisor**، مساعدك الذكي. أستطيع أن أبحث وأحلل وأفتح الصفحات وأنفذ لك المهام بعد موافقتك. أمثلة:' : "I'm **Smart Advisor**, your assistant. Examples:"}\n${examples(ctx).map(e => `- ${e}`).join('\n')}`;
}

export function examples(ctx: ToolContext): string[] {
  const ar = ctx.lang === 'ar';
  switch (ctx.caller.role) {
    case 'STUDENT':
      return ar
        ? ['معدلي كام ووضعي إيه؟', 'إزاي أرفع معدلي؟', 'إيه أنسب المواد أسجلها الترم ده؟', 'غيابي كام؟', 'ابعت جدولي المقترح للمرشد']
        : ['What is my GPA?', 'How can I raise my GPA?', 'Which courses should I take?', 'My absences?'];
    case 'ACADEMIC_ADVISOR':
      return ar
        ? ['مين الطلاب المعرضين للخطر؟', 'الطلاب اللي معدلهم أقل من 2', 'شوف ظروف الطالب عمر', 'مين لسه ما سجلش؟ ونزلهم Excel', 'اعتمد طلب تسجيل سارة', 'ابعت رسالة للطلاب اللي ما سجلوش: سجلوا قبل الخميس']
        : ['Who is at risk?', 'Students with GPA below 2', 'How is Omar doing?', 'Who has not registered?'];
    case 'INSTRUCTOR':
      return ar ? ['شُعبي هذا الفصل', 'تقرير غياب CS 201', 'ارصد لعمر في CS 201 أعمال سنة 35 ونهائي 50'] : ['My sections', 'Absences in CS 201'];
    case 'TEACHING_ASSISTANT':
      return ar ? ['شُعبي هذا الفصل', 'تقرير غياب CS 201'] : ['My sections', 'Absences in CS 201'];
    case 'ADMIN':
      return ar
        ? ['إحصائيات القسم', 'مين لسه ما سجلش؟', 'الطلاب المعرضين للخطر', 'زوّد سعة CS 301 لـ 50', 'إمتى الطالب يتفصل حسب اللائحة؟']
        : ['Department statistics', 'Who has not registered?', 'Students at risk'];
    case 'DEPARTMENT_HEAD':
      return ar ? ['إحصائيات القسم', 'أكثر المقررات رسوباً', 'الطلاب المعرضين للخطر'] : ['Department statistics', 'Students at risk'];
    case 'PROCESS_OFFICER':
      return ar ? ['مين لسه ما سجلش؟', 'شوف بيانات الطالب عمر', 'إحصائيات القسم'] : ['Who has not registered?', 'Department statistics'];
    default:
      return [];
  }
}
