import { useState } from 'react';
import { Navigate, NavLink, Outlet, useNavigate } from 'react-router';
import { ROLE_LABEL, type Role } from '../../shared/roles';
import { useLogout, useSession } from '../lib/session';

const NAV: Record<Role, { to: string; label: string; end?: boolean }[]> = {
  hod: [
    { to: '/command', label: 'Command', end: true },
    { to: '/command/faculty', label: 'Faculty' },
    { to: '/command/students', label: 'Students' },
    { to: '/command/problems', label: 'Problem statements' },
    { to: '/command/audit', label: 'Audit trail' },
  ],
  faculty: [
    { to: '/mentor', label: 'Overview', end: true },
    { to: '/mentor/students', label: 'My students' },
    { to: '/mentor/problems', label: 'Problem statements' },
  ],
  student: [{ to: '/workspace', label: 'Workspace', end: true }],
};

function Mark() {
  return (
    <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
      <circle cx="16" cy="16" r="11" fill="none" stroke="#F2B544" strokeOpacity=".5" />
      <ellipse cx="16" cy="16" rx="14" ry="5" fill="none" stroke="#5ED6E8" strokeOpacity=".6" transform="rotate(-24 16 16)" />
      <circle cx="16" cy="16" r="4.5" fill="#F2B544" />
    </svg>
  );
}

export function AppShell() {
  const { session, loading } = useSession();
  const logout = useLogout();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  if (loading) return null;
  if (!session) return <Navigate to="/login" replace />;
  const { user } = session;
  const links = NAV[user.role];

  const signOut = () => logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) });

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 btn btn-primary">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-line bg-void/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-6 px-4 md:px-8">
          <NavLink to={links[0]!.to} className="flex items-center gap-2.5" aria-label="COBOT home">
            <Mark />
            <span className="type-title text-lg tracking-wide" style={{ fontStretch: '125%' }}>
              COBOT
            </span>
          </NavLink>

          <nav aria-label="Primary" className="hidden h-full items-stretch md:flex">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.end ?? false}
                className={({ isActive }) =>
                  `relative flex items-center px-4 text-sm transition-colors ${
                    isActive
                      ? 'text-arc after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-arc after:shadow-[0_0_12px_#F2B544]'
                      : 'text-slate hover:text-ion'
                  }`
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-4">
            <div className="hidden text-right leading-tight sm:block">
              <div className="text-sm text-ion">{user.name}</div>
              <div className="flex items-center justify-end gap-1.5 text-xs text-slate">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-signal shadow-[0_0_8px_#5ED6E8]" aria-hidden />
                {ROLE_LABEL[user.role]}
              </div>
            </div>
            <button className="btn btn-quiet hidden px-3 py-1.5 text-sm md:inline-flex" onClick={signOut} disabled={logout.isPending}>
              Sign out
            </button>
            <button
              className="btn btn-quiet px-3 py-1.5 text-sm md:hidden"
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              onClick={() => setMenuOpen((o) => !o)}
            >
              Menu
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav id="mobile-nav" aria-label="Primary" className="border-t border-line px-4 pb-4 md:hidden">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.end ?? false}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) => `block border-b border-line py-3 text-sm ${isActive ? 'text-arc' : 'text-ion'}`}
              >
                {l.label}
              </NavLink>
            ))}
            <button className="mt-3 text-sm text-slate" onClick={signOut}>
              Sign out
            </button>
          </nav>
        )}
      </header>
      <main id="main" className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 md:px-8 md:pt-10">
        <Outlet />
      </main>
    </div>
  );
}
