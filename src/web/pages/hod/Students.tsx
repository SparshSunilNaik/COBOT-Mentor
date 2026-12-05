import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StudentTable } from '../../components/StudentTable';
import { EmptyState, ErrorNotice, Loading, Pane } from '../../components/ui';
import { api, ApiRequestError } from '../../lib/api';
import type { FacultyRow, Page, StudentRow } from '../../lib/types';
import { CreateAccountDrawer } from './Faculty';

export function HodStudents() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const students = useInfiniteQuery({
    queryKey: ['hod', 'students'],
    queryFn: ({ pageParam }) => api<Page<StudentRow>>(`/hod/students?limit=25${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const faculty = useQuery({ queryKey: ['hod', 'faculty'], queryFn: () => api<{ items: FacultyRow[] }>('/hod/faculty') });
  const assign = useMutation({
    mutationFn: (v: { facultyId: string; studentId: string }) => api('/hod/assignments', { method: 'POST', body: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hod'] }),
  });

  const rows = students.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="type-display text-3xl md:text-4xl">Students</h1>
          <p className="mt-2 text-slate">Assign each student a faculty mentor. A student has one mentor at a time.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setOpen(true)}>
          Add student
        </button>
      </div>
      {assign.isError && (
        <div className="mb-4">
          <ErrorNotice error={assign.error instanceof ApiRequestError ? assign.error : new Error('Could not update the mentor')} />
        </div>
      )}
      <Pane tier="primary">
        {students.isPending ? (
          <Loading />
        ) : students.isError ? (
          <ErrorNotice error={students.error} onRetry={() => students.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No students yet">Add students, then assign each one a faculty mentor.</EmptyState>
        ) : (
          <>
            <StudentTable
              rows={rows}
              basePath="/command/students"
              showMentor
              renderAction={(r) => (
                <label className="inline-flex items-center gap-2 text-xs text-slate">
                  <span className="sr-only">Mentor for {r.name}</span>
                  <select
                    className="field w-44 py-1.5 text-sm"
                    value={r.facultyId ?? ''}
                    disabled={assign.isPending || faculty.isPending}
                    onChange={(e) => e.target.value && assign.mutate({ facultyId: e.target.value, studentId: r.id })}
                  >
                    <option value="" disabled>
                      Assign mentor…
                    </option>
                    {faculty.data?.items.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            />
            {students.hasNextPage && (
              <button className="btn btn-quiet mt-4" onClick={() => students.fetchNextPage()} disabled={students.isFetchingNextPage}>
                {students.isFetchingNextPage ? 'Loading…' : 'Show more students'}
              </button>
            )}
          </>
        )}
      </Pane>
      <CreateAccountDrawer role="student" open={open} onClose={() => setOpen(false)} />
    </>
  );
}
