import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Hero } from '../../components/Hero';
import { StageDistribution } from '../../components/StageDistribution';
import { StudentTable } from '../../components/StudentTable';
import { EmptyState, ErrorNotice, Loading, Pane, Readout } from '../../components/ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import type { Page, StageCounts, StudentRow } from '../../lib/types';

interface Overview {
  counts: { students: number; activeProjects: number; publishedProblems: number; draftProblems: number };
  stageDistribution: StageCounts;
}

/** "Prof. Vikram Mehta" → "Prof. Mehta"; names without an honorific stay as given. */
function formalName(name: string) {
  const parts = name.trim().split(/\s+/);
  return /^(Dr|Prof|Mr|Ms|Mrs)\.?$/i.test(parts[0] ?? '') && parts.length > 2 ? `${parts[0]} ${parts.at(-1)}` : name;
}

export function FacultyOverview() {
  const { session } = useSession();
  const overview = useQuery({ queryKey: ['faculty', 'overview'], queryFn: () => api<Overview>('/faculty/overview') });
  const students = useQuery({ queryKey: ['faculty', 'students', 'first'], queryFn: () => api<Page<StudentRow>>('/faculty/students?limit=8') });
  const c = overview.data?.counts;

  return (
    <>
      <Hero
        heading={<>Good to see you, {formalName(session?.user.name ?? '')}.</>}
        lead="Where each of your students stands, drawn from their live project records."
        readouts={
          c ? (
            <>
              <Readout value={c.students} label="Students you mentor" />
              <Readout value={c.activeProjects} label="Active projects" tone="arc" />
              <Readout value={c.publishedProblems} label="Published briefs" />
              <Readout value={c.draftProblems} label="Drafts in progress" tone={c.draftProblems ? 'ember' : 'ion'} />
            </>
          ) : null
        }
      />
      {overview.isError && <ErrorNotice error={overview.error} onRetry={() => overview.refetch()} />}
      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <Pane title="My students" tier="primary" aside={<Link to="/mentor/students" className="hover:text-arc">All students</Link>}>
          {students.isPending ? (
            <Loading />
          ) : students.isError ? (
            <ErrorNotice error={students.error} onRetry={() => students.refetch()} />
          ) : students.data.items.length === 0 ? (
            <EmptyState title="No students assigned yet">Your head of department assigns students to you.</EmptyState>
          ) : (
            <StudentTable rows={students.data.items} basePath="/mentor/students" />
          )}
        </Pane>
        <div className="space-y-6">
          <Pane title="Project stages">{overview.data ? <StageDistribution data={overview.data.stageDistribution} /> : <Loading />}</Pane>
          <Pane title="Students who may need guidance">
            <EmptyState title="Not enough evidence yet">
              COBOT flags students here once assessed conversations show a pattern worth your attention. No flags means no evidence
              yet, not that everyone is fine.
            </EmptyState>
          </Pane>
        </div>
      </div>
    </>
  );
}
