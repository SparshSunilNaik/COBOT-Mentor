import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { STAGE_LABEL, type ProjectStage } from '../../../shared/roles';
import { FlagList, LevelDistribution, ObservationNotice, type DimensionAggregate, type GuidanceFlag } from '../../components/learning';
import { EmptyState, ErrorNotice, Loading, Pane, Readout } from '../../components/ui';
import { api, formatRelative } from '../../lib/api';

interface Drill {
  faculty: { id: string; name: string; email: string; title: string | null; status: string };
  students: {
    id: string;
    name: string;
    rollNumber: string | null;
    project: { title: string; stage: ProjectStage; updatedAt: number } | null;
    records: number;
    sufficientRecords: number;
    flags: GuidanceFlag[];
  }[];
  learning: DimensionAggregate[];
  guidanceCounts: { needsGuidance: number; evidenceGaps: number; notYetAssessed: number };
}

/** HOD drill-down: one faculty mentor, their students, and the learning evidence for that group. */
export function HodFacultyDetail() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['hod', 'faculty', id], queryFn: () => api<Drill>(`/hod/faculty/${id}`) });
  if (q.isPending) return <Loading label="Loading faculty member" />;
  if (q.isError)
    return (
      <div className="space-y-4">
        <ErrorNotice error={q.error} />
        <Link to="/command/faculty" className="text-sm text-arc">
          Back to faculty
        </Link>
      </div>
    );
  const d = q.data;
  const withEvidence = d.students.filter((s) => s.sufficientRecords > 0).length;
  return (
    <>
      <Link to="/command/faculty" className="text-sm text-slate hover:text-arc">
        Faculty
      </Link>
      <div className="mb-8 mt-2">
        <h1 className="type-display text-3xl md:text-4xl">{d.faculty.name}</h1>
        <p className="mt-2 text-slate">{d.faculty.title ?? d.faculty.email}</p>
      </div>
      <div className="mb-8 grid grid-cols-2 gap-6 md:grid-cols-4">
        <Readout value={d.students.length} label="Students" />
        <Readout value={withEvidence} label="With assessed evidence" tone="arc" />
        <Readout value={d.guidanceCounts.needsGuidance} label="May need guidance" tone={d.guidanceCounts.needsGuidance ? 'ember' : 'ion'} />
        <Readout value={d.guidanceCounts.notYetAssessed} label="Not yet assessed" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1.35fr_1fr]">
        <Pane title="Students" tier="primary">
          {d.students.length === 0 ? (
            <EmptyState title="No students assigned">Assign students to this mentor from the Students page.</EmptyState>
          ) : (
            <ul className="divide-y divide-line/60">
              {d.students.map((s) => (
                <li key={s.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <Link to={`/command/students/${s.id}`} className="text-ion hover:text-arc">
                      {s.name}
                    </Link>
                    <span className="text-xs tabular-nums text-slate">
                      {s.records} records · {s.sufficientRecords} with evidence
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate">
                    {s.project ? `${s.project.title} · ${STAGE_LABEL[s.project.stage]} · updated ${formatRelative(s.project.updatedAt)}` : 'No project yet'}
                  </div>
                  {s.flags.length > 0 && (
                    <div className="mt-2">
                      <FlagList flags={s.flags} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Pane>
        <Pane title="Learning evidence for this group">
          {d.students.every((s) => s.records === 0) ? (
            <EmptyState title="No assessed evidence yet">Nothing is estimated for students without assessments.</EmptyState>
          ) : (
            <div className="space-y-4">
              <ObservationNotice />
              <LevelDistribution data={d.learning} />
            </div>
          )}
        </Pane>
      </div>
    </>
  );
}
