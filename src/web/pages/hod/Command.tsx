import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Hero } from '../../components/Hero';
import { StageDistribution } from '../../components/StageDistribution';
import { EmptyState, ErrorNotice, Loading, Pane, Readout } from '../../components/ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import type { FacultyRow, StageCounts } from '../../lib/types';

interface Overview {
  department: { name: string; code: string } | null;
  counts: {
    faculty: number;
    students: number;
    unassignedStudents: number;
    activeProjects: number;
    publishedProblems: number;
    draftProblems: number;
  };
  stageDistribution: StageCounts;
}

export function HodCommand() {
  const { session } = useSession();
  const overview = useQuery({ queryKey: ['hod', 'overview'], queryFn: () => api<Overview>('/hod/overview') });
  const faculty = useQuery({ queryKey: ['hod', 'faculty'], queryFn: () => api<{ items: FacultyRow[] }>('/hod/faculty') });
  const firstName = session?.user.name.replace(/^(Dr\.|Prof\.)\s*/, '').split(' ')[0];

  const c = overview.data?.counts;
  return (
    <>
      <Hero
        heading={<>Good to see you, {firstName}.</>}
        lead={
          overview.data?.department
            ? `${overview.data.department.name}. Everything below is drawn from live department records.`
            : 'Department overview'
        }
        readouts={
          c ? (
            <>
              <Readout value={c.faculty} label="Faculty mentors" />
              <Readout value={c.students} label="Students" />
              <Readout value={c.activeProjects} label="Active projects" tone="arc" />
              <Readout value={c.unassignedStudents} label="Students without a mentor" tone={c.unassignedStudents ? 'ember' : 'ion'} />
            </>
          ) : null
        }
      />
      {overview.isError && <ErrorNotice error={overview.error} onRetry={() => overview.refetch()} />}

      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <Pane title="Department project progression" tier="primary" aside={c ? `${c.publishedProblems} published briefs` : undefined}>
          {overview.isPending ? <Loading /> : overview.data && <StageDistribution data={overview.data.stageDistribution} />}
        </Pane>

        <Pane title="Faculty load" aside={<Link to="/command/faculty" className="hover:text-arc">Manage faculty</Link>}>
          {faculty.isPending ? (
            <Loading />
          ) : faculty.isError ? (
            <ErrorNotice error={faculty.error} onRetry={() => faculty.refetch()} />
          ) : faculty.data.items.length === 0 ? (
            <EmptyState title="No faculty yet">Add faculty mentors to start assigning students.</EmptyState>
          ) : (
            <ul className="space-y-4">
              {faculty.data.items.map((f) => {
                const max = Math.max(...faculty.data.items.map((x) => x.studentCount), 1);
                return (
                  <li key={f.id}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="text-ion">{f.name}</span>
                      <span className="tabular-nums text-slate">
                        {f.studentCount} students · {f.projectCount} projects
                      </span>
                    </div>
                    <div className="mt-2 h-1 overflow-hidden rounded bg-hull-2" aria-hidden>
                      <div className="h-full rounded bg-arc/80" style={{ width: `${(f.studentCount / max) * 100}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Pane>

        <Pane title="Learning analytics" className="lg:col-span-2">
          <EmptyState title="No assessed evidence yet">
            Learning trajectories appear after COBOT's assessment engine has reviewed enough mentorship conversations. Until then,
            nothing is estimated — an empty chart here means no evidence, not low performance.
          </EmptyState>
        </Pane>
      </div>
    </>
  );
}
