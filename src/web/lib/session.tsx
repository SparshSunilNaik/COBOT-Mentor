import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import { api, ApiRequestError, setCsrfToken, type SessionInfo } from './api';

const SessionContext = createContext<{ session: SessionInfo | null; loading: boolean }>({ session: null, loading: true });

export function SessionProvider({ children }: { children: ReactNode }) {
  const query = useQuery({
    queryKey: ['session'],
    queryFn: async () => {
      try {
        const s = await api<SessionInfo>('/auth/session');
        setCsrfToken(s.csrfToken);
        return s;
      } catch (e) {
        if (e instanceof ApiRequestError && e.status === 401) {
          setCsrfToken(null);
          return null;
        }
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  return (
    <SessionContext.Provider value={{ session: query.data ?? null, loading: query.isPending }}>{children}</SessionContext.Provider>
  );
}

export const useSession = () => useContext(SessionContext);

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; password: string }) => api<SessionInfo>('/auth/login', { method: 'POST', body: input }),
    onSuccess: (s) => {
      setCsrfToken(s.csrfToken);
      qc.setQueryData(['session'], s);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST' }),
    onSettled: () => {
      setCsrfToken(null);
      // Drop cached data from the previous user, but keep the mutation cache so callers' callbacks still run.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
      qc.setQueryData(['session'], null);
    },
  });
}
