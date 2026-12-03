import React, { useState, useEffect } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  Outlet,
  useNavigate,
  useLocation,
} from 'react-router-dom';
import { MotionConfig, motion } from 'motion/react';
import { AuthProvider, useAuth } from './context/AuthContext.js';
import { LanguageProvider, useLanguage } from './context/LanguageContext.js';
import { Header } from './components/common/Header.js';
import { LoginView } from './components/auth/LoginView.js';
import { Loader } from './components/ui/primitives.js';
import { ProtectedRoute } from './components/auth/ProtectedRoute.js';

// Views
import { StudentDashboard } from './components/student/StudentDashboard.js';
import { RecommendationsView } from './components/student/RecommendationsView.js';
import { StudyPlanView } from './components/student/StudyPlanView.js';
import { WhatIfSimulator } from './components/student/WhatIfSimulator.js';
import { GpaImprovementView } from './components/student/GpaImprovementView.js';
import { CourseRegistrationView } from './components/student/CourseRegistrationView.js';
import { SummerTrainingView } from './components/student/SummerTrainingView.js';
import { AdvisorDashboard } from './components/advisor/AdvisorDashboard.js';
import { InstructorDashboard } from './components/instructor/InstructorDashboard.js';
import { AdminDashboard } from './components/admin/AdminDashboard.js';
import { DepartmentHeadDashboard } from './components/department/DepartmentHeadDashboard.js';
import { ProcessOfficerRecordsView } from './components/process/ProcessOfficerRecordsView.js';
import { StudentAttendanceView } from './components/student/StudentAttendanceView.js';
import { AttendCheckInView } from './components/student/AttendCheckInView.js';
import { StaffAttendanceView } from './components/attendance/StaffAttendanceView.js';
import { RegistrationCenter } from './components/registration/RegistrationCenter.js';
import { roleHome, canOpenPath, getTabFromPath, getPathFromTab } from './components/common/navigation.js';
import { AssistantProvider } from './assistant/AssistantProvider.js';
import { AssistantDock } from './assistant/AssistantDock.js';
import { AgentLayer } from './assistant/AgentLayer.js';

const DashboardLayout: React.FC = () => {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const currentTab = getTabFromPath(location.pathname);

  const handleSelectTab = (tab: string) => {
    navigate(getPathFromTab(tab));
  };

  // Student pages are separate routes; staff areas keep one mounted dashboard
  // across their sub-pages, so their state (and loaded data) survives tab changes.
  const section = location.pathname.split('/')[1] || '';
  // After the assistant changes data (e.g. approves a schedule) the page reloads its data.
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    const onChanged = () => setRefreshKey(k => k + 1);
    window.addEventListener('assistant:data-changed', onChanged);
    return () => window.removeEventListener('assistant:data-changed', onChanged);
  }, []);
  const viewKey = `${section === 'student' ? location.pathname : section}#${refreshKey}`;

  return (
    <AssistantProvider>
    <div className="flex min-h-screen flex-col bg-platform text-ink-900">
      <Header currentTab={currentTab} onSelectTab={handleSelectTab} />
      <main id="app-shell-main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-7 pb-10 sm:px-6 lg:px-8 lg:py-9 lg:pb-12">
        <motion.div
          key={viewKey}
          // Opacity and a short rise only: no filter/transform is left behind once it
          // ends, so fixed elements inside the page (toasts) still sit on the screen.
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0, transitionEnd: { transform: 'none' } }}
          transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
        >
          <Routes>
            {/* Student pages: for students only (staff see students through their own pages) */}
            <Route
              element={
                <ProtectedRoute allowedRoles={['STUDENT']}>
                  <Outlet />
                </ProtectedRoute>
              }
            >
              <Route
                path="/student/dashboard"
                element={<StudentDashboard onNavigateTab={handleSelectTab} />}
              />
              <Route
                path="/student/recommendations"
                element={<RecommendationsView onNavigateTab={handleSelectTab} />}
              />
              <Route path="/student/study-plan" element={<StudyPlanView onNavigateTab={handleSelectTab} />} />
              <Route path="/student/what-if" element={<WhatIfSimulator />} />
              <Route path="/student/gpa-plan" element={<GpaImprovementView onNavigateTab={handleSelectTab} />} />
              <Route path="/student/registration" element={<CourseRegistrationView />} />
              <Route path="/student/training" element={<SummerTrainingView />} />
              <Route path="/student/attendance" element={<StudentAttendanceView />} />
              {/* Opened by scanning a lecture's QR code with the phone camera */}
              <Route path="/a/:token" element={<AttendCheckInView />} />
              <Route path="/attend/:sessionId/:token" element={<AttendCheckInView />} />
            </Route>

            {/* Advisor Protected Routes */}
            <Route
              path="/advisor/*"
              element={
                <ProtectedRoute allowedRoles={['ACADEMIC_ADVISOR', 'ADMIN']}>
                  <AdvisorDashboard currentTab={currentTab} onNavigateTab={handleSelectTab} />
                </ProtectedRoute>
              }
            />

            {/* Instructor Protected Routes */}
            <Route
              path="/instructor/*"
              element={
                <ProtectedRoute allowedRoles={['INSTRUCTOR', 'ADMIN']}>
                  <InstructorDashboard currentTab={currentTab} onNavigateTab={handleSelectTab} />
                </ProtectedRoute>
              }
            />

            {/* Teaching assistant: attendance for the sections they assist in */}
            <Route
              path="/ta/*"
              element={
                <ProtectedRoute allowedRoles={['TEACHING_ASSISTANT', 'ADMIN']}>
                  <StaffAttendanceView />
                </ProtectedRoute>
              }
            />

            {/* Admin Protected Routes */}
            <Route
              path="/admin/*"
              element={
                <ProtectedRoute allowedRoles={['ADMIN']}>
                  <AdminDashboard currentTab={currentTab} onNavigateTab={handleSelectTab} />
                </ProtectedRoute>
              }
            />

            {/* Department Head Protected Routes */}
            <Route
              path="/department/*"
              element={
                <ProtectedRoute allowedRoles={['DEPARTMENT_HEAD', 'ADMIN']}>
                  <DepartmentHeadDashboard currentTab={currentTab} onNavigateTab={handleSelectTab} />
                </ProtectedRoute>
              }
            />

            {/* Process Officer Protected Routes */}
            <Route
              path="/process/*"
              element={
                <ProtectedRoute allowedRoles={['PROCESS_OFFICER', 'ADMIN']}>
                  {currentTab === 'process-registration' ? <RegistrationCenter mode="readonly" /> : <ProcessOfficerRecordsView />}
                </ProtectedRoute>
              }
            />

            {/* Catch-all for inside protected area */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </motion.div>
      </main>

      {/* Bottom padding keeps the footer text above the floating Smart Advisor button. */}
      <footer className="no-print border-t border-ink-200 bg-paper/60">
        <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-1 px-4 pt-4 pb-[92px] text-[12px] text-ink-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>
            <span className="font-semibold text-ink-700">
              {t('مشروع تخرج: المستشار الأكاديمي الذكي', 'Graduation project: Smart Academic Advisor')}
            </span>
            <span className="mx-2 text-ink-300" aria-hidden="true">|</span>
            {t('برنامج علوم الحاسب بنظام الساعات المعتمدة', 'Computer Science credit-hour programme')}
          </p>
          <p>{t('متوافق مع بيانات نظام ابن الهيثم لشؤون الطلاب', 'Works with Ibn Al-Haitham student records')}</p>
        </div>
      </footer>
      <AssistantDock />
      <AgentLayer />
    </div>
    </AssistantProvider>
  );
};

// Root index redirector based on authenticated user's role
const RoleBasedRedirect: React.FC = () => {
  const { currentUser, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="grid min-h-screen place-items-center bg-platform">
        <Loader />
      </div>
    );
  }

  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }

  return <Navigate to={roleHome(currentUser.role)} replace />;
};

const LoginPageContainer: React.FC = () => {
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Once signed in, go back to the page that asked for sign-in (e.g. a scanned
  // attendance QR link), or else to the role's own landing page.
  useEffect(() => {
    if (!currentUser) return;
    const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
    // Only go back to a page this account may open (a student's page never opens for staff).
    const back = from?.pathname && canOpenPath(currentUser.role, from.pathname) ? `${from.pathname}${from.search || ''}` : null;
    navigate(back || roleHome(currentUser.role), { replace: true });
  }, [currentUser, navigate, location.state]);

  return (
    <LoginView
      onSuccess={() => {
        // Will trigger the above redirect effect once currentUser updates in AuthContext
      }}
    />
  );
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
    <LanguageProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public Login Route */}
            <Route path="/login" element={<LoginPageContainer />} />

            {/* Root Route: Redirects based on auth status and role */}
            <Route path="/" element={<RoleBasedRedirect />} />

            {/* All Protected Dashboard Routes */}
            <Route
              path="/*"
              element={
                <ProtectedRoute>
                  <DashboardLayout />
                </ProtectedRoute>
              }
            />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </LanguageProvider>
    </MotionConfig>
  );
}
