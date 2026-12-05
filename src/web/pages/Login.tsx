import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { ROLE_LABEL, type Role } from '../../shared/roles';
import { IntelligenceCore } from '../components/core/IntelligenceCore';
import { api, ApiRequestError, ROLE_HOME } from '../lib/api';
import { useLogin, useSession } from '../lib/session';

interface DemoAccount {
  email: string;
  name: string;
  role: Role;
}

export function LoginPage() {
  const { session } = useSession();
  const login = useLogin();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Development only: the endpoint returns 404 in any other environment, so nothing renders.
  const demo = useQuery({
    queryKey: ['demo-accounts'],
    queryFn: () => api<{ items: DemoAccount[] }>('/meta/demo-accounts'),
    retry: false,
    staleTime: Infinity,
  });

  if (session) return <Navigate to={ROLE_HOME[session.user.role]} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ email, password }, { onSuccess: (s) => navigate(ROLE_HOME[s.user.role], { replace: true }) });
  };

  const coreState = login.isPending ? 'processing' : login.isError ? 'error' : 'idle';
  const error = login.error instanceof ApiRequestError ? login.error.message : login.error ? 'Sign-in failed. Try again.' : null;

  return (
    <main className="relative grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative flex flex-col justify-between overflow-hidden border-b border-line px-6 py-8 md:px-12 lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-3 text-sm text-slate">
          <span className="type-title text-base text-ion" style={{ fontStretch: '125%' }}>
            COBOT
          </span>
          <span>Academic project mentor</span>
        </div>
        <div className="my-10 flex flex-col items-center gap-10 lg:my-0">
          <IntelligenceCore state={coreState} size={360} className="max-w-full" />
          <div className="max-w-md text-center">
            <h1 className="type-display text-4xl md:text-5xl">Think it through, together.</h1>
            <p className="mt-4 text-slate">
              COBOT helps you understand your problem, shape its scope and plan your build — without doing the work for you.
            </p>
          </div>
        </div>
        <p className="text-xs text-slate">Mentorship conversations are part of your academic record and may be reviewed by authorised faculty.</p>
      </section>

      <section className="flex items-center justify-center px-6 py-12 md:px-12">
        <div className="w-full max-w-sm">
          <h2 className="type-title text-2xl">Sign in</h2>
          <p className="mt-1 text-sm text-slate">Use the account your department created for you.</p>
          <form className="mt-8 space-y-5" onSubmit={submit} noValidate>
            <div className="space-y-1.5">
              <label htmlFor="email" className="block text-sm">
                Email
              </label>
              <input id="email" className="field" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="password" className="block text-sm">
                Password
              </label>
              <input
                id="password"
                className="field"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-fault">
                {error}
              </p>
            )}
            <button className="btn btn-primary w-full" type="submit" disabled={login.isPending || !email || !password}>
              {login.isPending ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          {demo.data && demo.data.items.length > 0 && (
            <div className="mt-10 border-t border-line pt-6">
              <p className="text-sm text-ion">Local demo accounts</p>
              <p className="mt-1 text-xs text-slate">Synthetic data, shown only in local development. The shared password is in the README.</p>
              <ul className="mt-4 space-y-1">
                {demo.data.items.map((a) => (
                  <li key={a.email}>
                    <button
                      type="button"
                      className="flex w-full items-baseline justify-between gap-3 rounded px-2 py-1.5 text-left text-sm hover:bg-hull-2"
                      onClick={() => setEmail(a.email)}
                    >
                      <span className="truncate text-ion">{a.name}</span>
                      <span className="shrink-0 text-xs text-slate">{ROLE_LABEL[a.role]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
