import { useInfiniteQuery } from '@tanstack/react-query';
import { EmptyState, ErrorNotice, Loading, Pane } from '../../components/ui';
import { api, formatRelative } from '../../lib/api';
import type { Page } from '../../lib/types';

interface AuditRow {
  id: string;
  action: string;
  actorName: string;
  actorRole: string | null;
  targetType: string | null;
  createdAt: number;
}

const ACTION_TEXT: Record<string, string> = {
  'auth.login': 'signed in',
  'auth.login_failed': 'had a failed sign-in',
  'auth.logout': 'signed out',
  'user.create': 'created an account',
  'faculty_assignment.create': 'assigned a mentor',
  'faculty_assignment.revoke': 'removed a mentor assignment',
  'problem.create': 'created a problem statement',
  'problem.update': 'updated a problem statement',
  'problem.assign': 'assigned a project',
  'student.view': 'viewed a student profile',
  'conversation.inspect': 'inspected a conversation',
  'assessment.view': 'viewed learning evidence',
};

export function HodAudit() {
  const q = useInfiniteQuery({
    queryKey: ['hod', 'audit'],
    queryFn: ({ pageParam }) => api<Page<AuditRow>>(`/hod/audit${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <div className="mb-8">
        <h1 className="type-display text-3xl md:text-4xl">Audit trail</h1>
        <p className="mt-2 text-slate">Security-relevant actions across your department, newest first.</p>
      </div>
      <Pane tier="primary">
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorNotice error={q.error} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="Nothing recorded yet" />
        ) : (
          <ol className="divide-y divide-line/60">
            {rows.map((r) => (
              <li key={r.id} className="flex items-baseline justify-between gap-4 py-3 text-sm">
                <span>
                  <span className="text-ion">{r.actorName}</span> <span className="text-slate">{ACTION_TEXT[r.action] ?? r.action}</span>
                </span>
                <time className="shrink-0 text-xs text-slate" dateTime={new Date(r.createdAt).toISOString()}>
                  {formatRelative(r.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        )}
        {q.hasNextPage && (
          <button className="btn btn-quiet mt-4" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
            Show older entries
          </button>
        )}
      </Pane>
    </>
  );
}
