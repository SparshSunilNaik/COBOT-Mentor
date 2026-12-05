import { useQuery } from '@tanstack/react-query';
import { ProblemCard } from '../../components/ProblemCard';
import { EmptyState, ErrorNotice, Loading } from '../../components/ui';
import { api } from '../../lib/api';
import type { Problem } from '../../lib/types';

export function HodProblems() {
  const list = useQuery({ queryKey: ['hod', 'problems'], queryFn: () => api<{ items: Problem[] }>('/hod/problems') });
  return (
    <>
      <div className="mb-8">
        <h1 className="type-display text-3xl md:text-4xl">Problem statements</h1>
        <p className="mt-2 text-slate">Every brief written by faculty in your department.</p>
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNotice error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No problem statements yet">Faculty create briefs from their Problem statements page.</EmptyState>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {list.data.items.map((p) => (
            <ProblemCard key={p.id} problem={p} byline={p.authorName} />
          ))}
        </div>
      )}
    </>
  );
}
