import { useInfiniteQuery } from '@tanstack/react-query';
import { StudentTable } from '../../components/StudentTable';
import { EmptyState, ErrorNotice, Loading, Pane } from '../../components/ui';
import { api } from '../../lib/api';
import type { Page, StudentRow } from '../../lib/types';

export function FacultyStudents() {
  const q = useInfiniteQuery({
    queryKey: ['faculty', 'students'],
    queryFn: ({ pageParam }) => api<Page<StudentRow>>(`/faculty/students?limit=25${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <div className="mb-8">
        <h1 className="type-display text-3xl md:text-4xl">My students</h1>
        <p className="mt-2 text-slate">Students your head of department has assigned to you.</p>
      </div>
      <Pane tier="primary">
        {q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorNotice error={q.error} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No students assigned yet">Your head of department assigns students to you.</EmptyState>
        ) : (
          <StudentTable rows={rows} basePath="/mentor/students" />
        )}
        {q.hasNextPage && (
          <button className="btn btn-quiet mt-4" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
            Show more students
          </button>
        )}
      </Pane>
    </>
  );
}
