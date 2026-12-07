import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Hero } from '../../components/Hero';
import { StageDistribution } from '../../components/StageDistribution';
import { FlagList, ObservationNotice, SyntheticNotice, type GuidanceFlag } from '../../components/learning';
import { StudentTable } from '../../components/StudentTable';
import { EmptyState, ErrorNotice, Loading, Pane, Readout } from '../../components/ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import type { Page, StageCounts, StudentRow } from '../../lib/types';

interface GuidanceItem {
  student: { id: string; name: string; rollNumber: string | null };
  records: number;
  sufficientRecords: number;
  lastAssessedAt: number | null;
  synthetic: boolean;
  flags: GuidanceFlag[];
}
interface Guidance {
  needsGuidance: GuidanceItem[];
  evidenceGaps: GuidanceItem[];
  notYetAssessed: { id: string; name: string }[];
  students: number;
}

/** Deterministic flags over persisted assessments; separates possible difficulties from missing evidence. */
export function GuidancePane({ scope }: { scope: 'faculty' | 'hod' }) {
  const base = scope === 'hod' ? '/command/students' : '/mentor/students';
  const q = useQuery({ queryKey: [scope, 'guidance'], queryFn: () => api<Guidance>(`/${scope}/guidance`) });
  const g = q.data;
  const row = (i: GuidanceItem) => (
    <li key={i.student.id} className="border-b border-line/60 pb-3 last:border-0 last:pb-0">
      <Link to={`${base}/${i.student.id}`} className="text-ion hover:text-arc">
        {i.student.name}
      </Link>
      <span className="text-xs text-slate"> · {i.sufficientRecords} records with evidence</span>
      <div className="mt-1.5">
        <FlagList flags={i.flags} />
      </div>
    </li>
  );
  return (
    <Pane title="Students who may need guidance" aside={g ? `${g.students} students` : undefined}>
      {q.isPending ? (
        <Loading />
      ) : q.isError || !g ? (
        <ErrorNotice error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-4">
          {[...g.needsGuidance, ...g.evidenceGaps].some((i) => i.synthetic) && <SyntheticNotice />}
          {g.needsGuidance.length === 0 ? (
            <EmptyState title="No flags">
              No assessed pattern currently calls for attention. {g.notYetAssessed.length > 0 && `${g.notYetAssessed.length} of ${g.students} students have no assessments yet, so this is not a statement that everyone is fine.`}
            </EmptyState>
          ) : (
            <ul className="space-y-3">{g.needsGuidance.map(row)}</ul>
          )}
          {g.evidenceGaps.length > 0 && (
            <div>
              <h3 className="type-title mb-2 text-sm text-ion">Not yet observable</h3>
              <ul className="space-y-3">{g.evidenceGaps.map(row)}</ul>
            </div>
          )}
          <ObservationNotice />
        </div>
      )}
    </Pane>
  );
}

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
          <GuidancePane scope="faculty" />
        </div>
      </div>
    </>
  );
}
