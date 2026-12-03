import type { UserRole } from '../../src/types/index.js';

/**
 * The pages each role can open, as the assistant describes them to the model.
 * Same ids as the navigation in src/components/common/navigation.ts.
 */
export interface PageInfo {
  id: string;
  path: string;
  ar: string;
  en: string;
  /** What is on the page, so the model knows where to show things. */
  about: string;
}

const P = (id: string, path: string, ar: string, en: string, about: string): PageInfo => ({ id, path, ar, en, about });

export const PAGES_BY_ROLE: Record<UserRole, PageInfo[]> = {
  STUDENT: [
    P('student-dashboard', '/student/dashboard', 'لوحتي', 'Overview', 'GPA, credits, warnings, current courses, route to graduation'),
    P('student-attendance', '/student/attendance', 'الحضور', 'Attendance', 'absences per course, remaining allowed absences, QR check-in'),
    P('student-recommendations', '/student/recommendations', 'التوصيات', 'Recommendations', 'suggested courses with reasons'),
    P('student-study-plan', '/student/study-plan', 'خطة التخرج', 'Study plan', 'remaining courses spread over terms until graduation'),
    P('student-what-if', '/student/what-if', 'ماذا لو؟', 'What-if', 'try hypothetical grades and see the GPA'),
    P('student-gpa-plan', '/student/gpa-plan', 'تحسين المعدل', 'GPA recovery', 'three plans (conservative, balanced, aggressive) to lift the GPA'),
    P('student-registration', '/student/registration', 'التسجيل', 'Registration', 'build the term schedule and send it to the advisor'),
    P('student-training', '/student/training', 'التدريب الصيفي', 'Training', 'summer training hours and proof upload'),
  ],
  ACADEMIC_ADVISOR: [
    P('advisor-dashboard', '/advisor/dashboard', 'فرز الطلاب', 'Risk triage', 'students ordered by risk; a search box; filter tiles to click by label: «خطر حرج», «خطر مرتفع», «تحت معدل 2.00», «بانتظار قرارك»; a «مراجعة» button per student'),
    P('advisor-plans', '/advisor/plans', 'الاعتمادات', 'Approvals', 'registration requests and study plans waiting for the advisor'),
    P('advisor-registration', '/advisor/registration', 'متابعة التسجيل', 'Registration follow-up', 'registration stage of every student; stage tiles to click: «لم يسجّل بعد», «بانتظار اعتماد المرشد», «أُعيد للتعديل», «مسجّل»; a search box; «تنزيل القائمة Excel»; «كشوف المقررات» tab'),
    P('advisor-students', '/advisor/students', 'طلابي', 'My students', 'all assigned students; a search box; per student «السجل الموثق» (transcript) and «توجيه» buttons'),
  ],
  INSTRUCTOR: [
    P('instructor-grades', '/instructor/grades', 'رصد الدرجات', 'Grades', 'coursework (40) and final (60) marks per student'),
    P('instructor-attendance', '/instructor/attendance', 'الحضور', 'Attendance', 'QR attendance sessions, absence reports, Excel'),
  ],
  TEACHING_ASSISTANT: [
    P('ta-attendance', '/ta/attendance', 'الحضور', 'Attendance', 'section attendance by QR or by hand, absence reports'),
  ],
  ADMIN: [
    P('admin-dashboard', '/admin/dashboard', 'نظرة عامة', 'Overview', 'system, database and sync status'),
    P('head-analytics', '/department/analytics', 'الإحصاءات', 'Statistics', 'department indicators, risk distribution, failure hotspots, seat demand'),
    P('admin-registration', '/admin/registration', 'التسجيل', 'Registration', 'registration stage of every student; stage tiles: «لم يسجّل بعد», «بانتظار اعتماد المرشد», «مسجّل»; search; «تنزيل القائمة Excel»; «كشوف المقررات» tab; register for any student'),
    P('admin-equivalency', '/admin/equivalency', 'الموازنة', 'Equivalency', 'transfer students course equivalency'),
    P('admin-users', '/admin/users', 'المستخدمون', 'Users', 'accounts and roles'),
    P('admin-courses', '/admin/courses', 'المقررات', 'Courses', 'course catalogue and prerequisites'),
    P('admin-offerings', '/admin/offerings', 'الشعب والمقاعد', 'Sections', 'sections and capacity'),
    P('admin-rules', '/admin/rules', 'اللائحة', 'Bylaw rules', 'bylaw rule values'),
    P('admin-import', '/admin/import', 'استيراد', 'Import', 'import students and courses'),
    P('admin-audit', '/admin/audit', 'سجل العمليات', 'Audit log', 'every change and who made it'),
  ],
  DEPARTMENT_HEAD: [
    P('head-analytics', '/department/analytics', 'المؤشرات', 'Analytics', 'department indicators and risk distribution'),
    P('head-hotspots', '/department/hotspots', 'بؤر الرسوب', 'Hotspots', 'courses with the highest failure rates'),
    P('head-seats', '/department/seats', 'ضغط المقاعد', 'Seat demand', 'seat demand against capacity'),
  ],
  PROCESS_OFFICER: [
    P('process-records', '/process/records', 'سجلات الطلاب', 'Student records', 'student records (read-only); a search box; per student «المقررات» and «السجل الموثق» buttons'),
    P('process-registration', '/process/registration', 'متابعة التسجيل', 'Registration', 'registration stages (tiles «لم يسجّل بعد», «مسجّل»…), section lists, Excel (read-only)'),
  ],
};

export const pagesFor = (role: UserRole): PageInfo[] => PAGES_BY_ROLE[role] || [];

export const pageById = (role: UserRole, id: string): PageInfo | undefined => pagesFor(role).find(p => p.id === id);

export const pageByPath = (role: UserRole, path: string): PageInfo | undefined =>
  pagesFor(role).find(p => path === p.path || path.startsWith(`${p.path}/`));
