import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import type { Role } from '../shared/roles';
import { AppShell } from './components/AppShell';
import { Loading } from './components/ui';
import { ROLE_HOME } from './lib/api';
import { useSession } from './lib/session';
import { FacultyOverview } from './pages/faculty/Overview';
import { FacultyProblems } from './pages/faculty/Problems';
import { FacultyStudents } from './pages/faculty/Students';
import { HodAudit } from './pages/hod/Audit';
import { HodCommand } from './pages/hod/Command';
import { HodFaculty } from './pages/hod/Faculty';
import { HodFacultyDetail } from './pages/hod/FacultyDetail';
import { HodProblems } from './pages/hod/Problems';
import { HodStudents } from './pages/hod/Students';
import { LoginPage } from './pages/Login';
import { StudentDetail } from './pages/shared/StudentDetail';
import { StudentWorkspace } from './pages/student/Workspace';

/** Client-side guard for navigation only. Authorisation is enforced by the API on every request. */
function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { session, loading } = useSession();
  const location = useLocation();
  if (loading) return <div className="p-8"><Loading label="Checking your session" /></div>;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (session.user.role !== role) return <Navigate to={ROLE_HOME[session.user.role]} replace />;
  return <>{children}</>;
}

function Home() {
  const { session, loading } = useSession();
  if (loading) return <div className="p-8"><Loading label="Starting COBOT" /></div>;
  return <Navigate to={session ? ROLE_HOME[session.user.role] : '/login'} replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<LoginPage />} />
        <Route element={<AppShell />}>
          <Route path="/command" element={<RequireRole role="hod"><HodCommand /></RequireRole>} />
          <Route path="/command/faculty" element={<RequireRole role="hod"><HodFaculty /></RequireRole>} />
          <Route path="/command/faculty/:id" element={<RequireRole role="hod"><HodFacultyDetail /></RequireRole>} />
          <Route path="/command/students" element={<RequireRole role="hod"><HodStudents /></RequireRole>} />
          <Route path="/command/students/:id" element={<RequireRole role="hod"><StudentDetail scope="hod" /></RequireRole>} />
          <Route path="/command/problems" element={<RequireRole role="hod"><HodProblems /></RequireRole>} />
          <Route path="/command/audit" element={<RequireRole role="hod"><HodAudit /></RequireRole>} />
          <Route path="/mentor" element={<RequireRole role="faculty"><FacultyOverview /></RequireRole>} />
          <Route path="/mentor/students" element={<RequireRole role="faculty"><FacultyStudents /></RequireRole>} />
          <Route path="/mentor/students/:id" element={<RequireRole role="faculty"><StudentDetail scope="faculty" /></RequireRole>} />
          <Route path="/mentor/problems" element={<RequireRole role="faculty"><FacultyProblems /></RequireRole>} />
          <Route path="/workspace" element={<RequireRole role="student"><StudentWorkspace /></RequireRole>} />
        </Route>
        <Route path="*" element={<Home />} />
      </Routes>
    </BrowserRouter>
  );
}
