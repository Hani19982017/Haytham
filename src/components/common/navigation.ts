import type { LucideIcon } from 'lucide-react';
import {
  Map as MapIcon,
  Signpost,
  Route,
  GitFork,
  TrendingUp,
  CalendarCheck,
  Briefcase,
  ShieldAlert,
  FileCheck2,
  Users,
  BookOpen,
  Gauge,
  UserCog,
  SlidersHorizontal,
  Scale,
  UploadCloud,
  History,
  BarChart3,
  Flame,
  PieChart,
  FileSpreadsheet,
  QrCode,
  ScanLine,
  ClipboardList,
  Repeat,
} from 'lucide-react';
import type { UserRole } from '../../types/index.js';

export interface NavStation {
  id: string;
  labelAr: string;
  labelEn: string;
  /** One plain sentence: what the page is for (used in the command palette). */
  hintAr: string;
  hintEn: string;
  icon: LucideIcon;
  /** Other pages shown as this station (e.g. the sub-pages of the statistics). */
  aliases?: string[];
}

export const NAV_BY_ROLE: Record<UserRole, NavStation[]> = {
  STUDENT: [
    {
      id: 'student-dashboard',
      labelAr: 'لوحتي',
      labelEn: 'Overview',
      hintAr: 'مسارك نحو التخرج، معدلك، ومقررات الفصل الحالي',
      hintEn: 'Your route to graduation, GPA and current courses',
      icon: MapIcon,
    },
    {
      id: 'student-attendance',
      labelAr: 'الحضور',
      labelEn: 'Attendance',
      hintAr: 'امسح رمز QR لتسجيل حضورك، وتابع غيابك والمتبقي لك في كل مقرر',
      hintEn: 'Scan the QR code to check in, and follow your absences in each course',
      icon: ScanLine,
    },
    {
      id: 'student-recommendations',
      labelAr: 'التوصيات',
      labelEn: 'Recommendations',
      hintAr: 'مقررات مقترحة لك مع سبب كل اقتراح',
      hintEn: 'Suggested courses with the reason for each',
      icon: Signpost,
    },
    {
      id: 'student-study-plan',
      labelAr: 'خطة التخرج',
      labelEn: 'Study plan',
      hintAr: 'توزيع المقررات المتبقية على الفصول حتى التخرج',
      hintEn: 'Remaining courses spread across terms until graduation',
      icon: Route,
    },
    {
      id: 'student-what-if',
      labelAr: 'ماذا لو؟',
      labelEn: 'What-if',
      hintAr: 'جرّب تقديرات افتراضية وشاهد أثرها على معدلك',
      hintEn: 'Try hypothetical grades and see the effect on your GPA',
      icon: GitFork,
    },
    {
      id: 'student-gpa-plan',
      labelAr: 'تحسين المعدل',
      labelEn: 'GPA recovery',
      hintAr: 'ثلاث خطط لرفع معدلك فوق 2.00',
      hintEn: 'Three plans to lift your GPA above 2.00',
      icon: TrendingUp,
    },
    {
      id: 'student-registration',
      labelAr: 'التسجيل',
      labelEn: 'Registration',
      hintAr: 'ابنِ جدول الفصل وأرسله للمرشد',
      hintEn: 'Build your term schedule and send it to your advisor',
      icon: CalendarCheck,
    },
    {
      id: 'student-training',
      labelAr: 'التدريب الصيفي',
      labelEn: 'Training',
      hintAr: 'سجّل ساعات التدريب الميداني (240 ساعة)',
      hintEn: 'Log your field training hours (240 hours)',
      icon: Briefcase,
    },
  ],
  ACADEMIC_ADVISOR: [
    {
      id: 'advisor-dashboard',
      labelAr: 'فرز الطلاب',
      labelEn: 'Risk triage',
      hintAr: 'الطلاب مرتبون حسب درجة الخطر الأكاديمي',
      hintEn: 'Students ordered by academic risk',
      icon: ShieldAlert,
    },
    {
      id: 'advisor-plans',
      labelAr: 'الاعتمادات',
      labelEn: 'Approvals',
      hintAr: 'جداول التسجيل وخطط الدراسة التي أرسلها طلابك وتنتظر قرارك',
      hintEn: 'Schedules and study plans your students sent for your decision',
      icon: FileCheck2,
    },
    {
      id: 'advisor-registration',
      labelAr: 'متابعة التسجيل',
      labelEn: 'Registration',
      hintAr: 'من سجّل ومن لم يسجّل بعد ومن ينتظر اعتمادك، مع الترتيب وتنزيل Excel والتسجيل للطالب',
      hintEn: 'Who has registered, who has not and who is waiting for you; sort, Excel, register for a student',
      icon: ClipboardList,
    },
    {
      id: 'advisor-students',
      labelAr: 'طلابي',
      labelEn: 'My students',
      hintAr: 'كل الطلاب المسندين إليك وسجلاتهم',
      hintEn: 'All students assigned to you and their records',
      icon: Users,
    },
  ],
  INSTRUCTOR: [
    {
      id: 'instructor-grades',
      labelAr: 'رصد الدرجات',
      labelEn: 'Grades',
      hintAr: 'أعمال السنة والامتحان النهائي لكل طالب',
      hintEn: 'Coursework and final marks for each student',
      icon: BookOpen,
    },
    {
      id: 'instructor-attendance',
      labelAr: 'الحضور',
      labelEn: 'Attendance',
      hintAr: 'خذ الحضور برمز QR أو يدوياً، وتقارير الغياب وكشوف Excel',
      hintEn: 'Take attendance by QR code or by hand; absence reports and Excel sheets',
      icon: QrCode,
    },
  ],
  TEACHING_ASSISTANT: [
    {
      id: 'ta-attendance',
      labelAr: 'الحضور',
      labelEn: 'Attendance',
      hintAr: 'خذ حضور السكاشن برمز QR أو يدوياً، وتقارير غياب الطلاب',
      hintEn: 'Take section attendance by QR code or by hand; student absence reports',
      icon: QrCode,
    },
  ],
  ADMIN: [
    {
      id: 'admin-dashboard',
      labelAr: 'نظرة عامة',
      labelEn: 'Overview',
      hintAr: 'حالة النظام وقاعدة البيانات والربط مع ابن الهيثم',
      hintEn: 'System, database and Ibn Al-Haitham sync status',
      icon: Gauge,
    },
    {
      id: 'head-analytics',
      aliases: ['head-hotspots', 'head-seats'],
      labelAr: 'الإحصاءات',
      labelEn: 'Statistics',
      hintAr: 'مؤشرات القسم: توزيع المخاطر وبؤر الرسوب وضغط المقاعد',
      hintEn: 'Department indicators: risk, failure hotspots and seat demand',
      icon: BarChart3,
    },
    {
      id: 'admin-registration',
      labelAr: 'التسجيل',
      labelEn: 'Registration',
      hintAr: 'حالة تسجيل كل الطلاب، كشوف أسماء الشعب، تنزيل Excel، والتسجيل لأي طالب',
      hintEn: 'Every student’s registration, section lists, Excel, and registering for any student',
      icon: ClipboardList,
    },
    {
      id: 'admin-equivalency',
      labelAr: 'الموازنة',
      labelEn: 'Equivalency',
      hintAr: 'طلاب الموازنة (المحوَّلون): معادلة مقرراتهم بتقديرات الكلية',
      hintEn: 'Transfer students: credit their courses on our grading scale',
      icon: Repeat,
    },
    {
      id: 'admin-users',
      labelAr: 'المستخدمون',
      labelEn: 'Users',
      hintAr: 'إنشاء الحسابات وتعديل الصلاحيات',
      hintEn: 'Create accounts and manage roles',
      icon: UserCog,
    },
    {
      id: 'admin-courses',
      labelAr: 'المقررات',
      labelEn: 'Courses',
      hintAr: 'دليل المقررات والمتطلبات السابقة',
      hintEn: 'Course catalogue and prerequisites',
      icon: BookOpen,
    },
    {
      id: 'admin-offerings',
      labelAr: 'الشعب والمقاعد',
      labelEn: 'Sections',
      hintAr: 'الشعب الدراسية وسعة كل شعبة',
      hintEn: 'Course sections and their capacity',
      icon: SlidersHorizontal,
    },
    {
      id: 'admin-rules',
      labelAr: 'اللائحة',
      labelEn: 'Bylaw rules',
      hintAr: 'قيم قواعد اللائحة الأكاديمية',
      hintEn: 'Academic bylaw rule values',
      icon: Scale,
    },
    {
      id: 'admin-import',
      labelAr: 'استيراد',
      labelEn: 'Import',
      hintAr: 'استيراد الطلاب والمقررات من CSV أو Excel',
      hintEn: 'Import students and courses from CSV or Excel',
      icon: UploadCloud,
    },
    {
      id: 'admin-audit',
      labelAr: 'سجل العمليات',
      labelEn: 'Audit log',
      hintAr: 'كل تغيير في النظام ومن قام به',
      hintEn: 'Every change in the system and who made it',
      icon: History,
    },
  ],
  DEPARTMENT_HEAD: [
    {
      id: 'head-analytics',
      labelAr: 'المؤشرات',
      labelEn: 'Analytics',
      hintAr: 'مؤشرات القسم وتوزيع المخاطر',
      hintEn: 'Department indicators and risk distribution',
      icon: BarChart3,
    },
    {
      id: 'head-hotspots',
      labelAr: 'بؤر الرسوب',
      labelEn: 'Hotspots',
      hintAr: 'المقررات الأعلى رسوباً',
      hintEn: 'Courses with the highest failure rates',
      icon: Flame,
    },
    {
      id: 'head-seats',
      labelAr: 'ضغط المقاعد',
      labelEn: 'Seat demand',
      hintAr: 'الطلب المتوقع على المقاعد مقابل السعة',
      hintEn: 'Expected seat demand against capacity',
      icon: PieChart,
    },
  ],
  PROCESS_OFFICER: [
    {
      id: 'process-records',
      labelAr: 'سجلات الطلاب',
      labelEn: 'Student records',
      hintAr: 'بيانات الطلاب والتسجيل (قراءة فقط)',
      hintEn: 'Student and registration records (read-only)',
      icon: FileSpreadsheet,
    },
    {
      id: 'process-registration',
      labelAr: 'متابعة التسجيل',
      labelEn: 'Registration',
      hintAr: 'من سجّل ومن لم يسجّل، وكشوف الشعب، وتنزيلها Excel (اطلاع فقط)',
      hintEn: 'Who has registered, section lists, Excel downloads (view only)',
      icon: ClipboardList,
    },
  ],
};

export const getStationsForRole = (role?: UserRole | null): NavStation[] => (role ? NAV_BY_ROLE[role] || [] : []);

/** Where each role lands after signing in. */
export const ROLE_HOME: Record<UserRole, string> = {
  STUDENT: '/student/dashboard',
  ACADEMIC_ADVISOR: '/advisor/dashboard',
  INSTRUCTOR: '/instructor/grades',
  TEACHING_ASSISTANT: '/ta/attendance',
  ADMIN: '/admin/dashboard',
  DEPARTMENT_HEAD: '/department/analytics',
  PROCESS_OFFICER: '/process/records',
};

export const roleHome = (role?: UserRole | null): string => (role && ROLE_HOME[role]) || '/student/dashboard';

/** The parts of the app each role may open (matches the role checks on the routes in App.tsx). */
const ROLE_AREAS: Record<UserRole, string[]> = {
  STUDENT: ['/student/', '/a/', '/attend/'],
  ACADEMIC_ADVISOR: ['/advisor/'],
  INSTRUCTOR: ['/instructor/'],
  TEACHING_ASSISTANT: ['/ta/'],
  ADMIN: ['/admin/', '/advisor/', '/instructor/', '/ta/', '/department/', '/process/'],
  DEPARTMENT_HEAD: ['/department/'],
  PROCESS_OFFICER: ['/process/'],
};

/** May this role open this page? */
export const canOpenPath = (role: UserRole | null | undefined, pathname: string): boolean =>
  !!role && (ROLE_AREAS[role] || []).some(area => `${pathname}/`.startsWith(area));

// Helper to map URL pathname to sidebar tab
export const getTabFromPath = (pathname: string): string => {
  const p = pathname.replace(/^\//, '');
  if (!p || p === 'student' || p === 'student/dashboard') return 'student-dashboard';
  if (p === 'student/recommendations') return 'student-recommendations';
  if (p === 'student/study-plan') return 'student-study-plan';
  if (p === 'student/what-if') return 'student-what-if';
  if (p === 'student/gpa-plan') return 'student-gpa-plan';
  if (p === 'student/registration') return 'student-registration';
  if (p === 'student/training') return 'student-training';
  if (p === 'student/attendance' || p.startsWith('attend/') || /^a\//i.test(p)) return 'student-attendance';

  if (p === 'advisor' || p === 'advisor/dashboard') return 'advisor-dashboard';
  if (p === 'advisor/plans') return 'advisor-plans';
  if (p === 'advisor/students') return 'advisor-students';
  if (p === 'advisor/registration') return 'advisor-registration';

  if (p === 'instructor' || p === 'instructor/grades') return 'instructor-grades';
  if (p === 'instructor/attendance') return 'instructor-attendance';

  if (p === 'ta' || p.startsWith('ta/')) return 'ta-attendance';

  if (p === 'admin' || p === 'admin/dashboard') return 'admin-dashboard';
  if (p === 'admin/users') return 'admin-users';
  if (p === 'admin/courses') return 'admin-courses';
  if (p === 'admin/offerings') return 'admin-offerings';
  if (p === 'admin/rules') return 'admin-rules';
  if (p === 'admin/import') return 'admin-import';
  if (p === 'admin/audit') return 'admin-audit';
  if (p === 'admin/registration') return 'admin-registration';
  if (p === 'admin/equivalency') return 'admin-equivalency';

  if (p === 'department' || p === 'department/analytics') return 'head-analytics';
  if (p === 'department/hotspots') return 'head-hotspots';
  if (p === 'department/seats') return 'head-seats';

  if (p === 'process' || p === 'process/records') return 'process-records';
  if (p === 'process/registration') return 'process-registration';

  return 'student-dashboard';
};

// Map sidebar tab selection back to URL route
export const getPathFromTab = (tab: string): string => {
  switch (tab) {
    case 'student-dashboard':
      return '/student/dashboard';
    case 'student-recommendations':
      return '/student/recommendations';
    case 'student-study-plan':
      return '/student/study-plan';
    case 'student-what-if':
      return '/student/what-if';
    case 'student-gpa-plan':
      return '/student/gpa-plan';
    case 'student-registration':
      return '/student/registration';
    case 'student-training':
      return '/student/training';
    case 'student-attendance':
      return '/student/attendance';

    case 'advisor-dashboard':
      return '/advisor/dashboard';
    case 'advisor-plans':
      return '/advisor/plans';
    case 'advisor-students':
      return '/advisor/students';
    case 'advisor-registration':
      return '/advisor/registration';

    case 'instructor-grades':
      return '/instructor/grades';
    case 'instructor-attendance':
      return '/instructor/attendance';

    case 'ta-attendance':
      return '/ta/attendance';

    case 'admin-dashboard':
      return '/admin/dashboard';
    case 'admin-users':
      return '/admin/users';
    case 'admin-courses':
      return '/admin/courses';
    case 'admin-offerings':
      return '/admin/offerings';
    case 'admin-rules':
      return '/admin/rules';
    case 'admin-import':
      return '/admin/import';
    case 'admin-audit':
      return '/admin/audit';
    case 'admin-registration':
      return '/admin/registration';
    case 'admin-equivalency':
      return '/admin/equivalency';

    case 'head-analytics':
      return '/department/analytics';
    case 'head-hotspots':
      return '/department/hotspots';
    case 'head-seats':
      return '/department/seats';

    case 'process-records':
      return '/process/records';
    case 'process-registration':
      return '/process/registration';

    default:
      return '/student/dashboard';
  }
};
