import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { STAGE_LABEL } from '../../../shared/roles';
import { EmptyState, ErrorNotice, Loading, Pane, StatusDot } from '../../components/ui';
import { api, formatRelative } from '../../lib/api';
import type { StaffStudentDetail } from '../../lib/types';

/** Staff drill-down into one student. HOD and faculty share it; the API decides what each may see. */
export function StudentDetail({ scope }: { scope: 'hod' | 'faculty' }) {
  const { id = '' } = useParams();
  const base = scope === 'hod' ? '/command/students' : '/mentor/students';
  const q = useQuery({ queryKey: [scope, 'student', id], queryFn: () => api<StaffStudentDetail>(`/${scope}/students/${id}`) });

  if (q.isPending) return <Loading label="Loading student" />;
  if (q.isError)
    return (
      <div className="space-y-4">
        <ErrorNotice error={q.error} />
        <Link to={base} className="text-sm text-arc">
          Back to students
        </Link>
      </div>
    );

  const { student, mentor, projects, learning } = q.data;
  return (
    <>
      <Link to={base} className="text-sm text-slate hover:text-arc">
        Students
      </Link>
      <div className="mb-8 mt-2">
        <h1 className="type-display text-3xl md:text-4xl">{student.name}</h1>
        <p className="mt-2 text-slate">
          {student.rollNumber} · {student.cohort ?? 'No cohort'} {mentor !== undefined && <>· Mentor: {mentor?.name ?? 'not assigned'}</>}
        </p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Pane title="Projects" tier="primary">
          {projects.length === 0 ? (
            <EmptyState title="No project assigned">Assign a published problem statement to start this student's project.</EmptyState>
          ) : (
            <ul className="space-y-4">
              {projects.map((p) => (
                <li key={p.id} className="border-b border-line/60 pb-4 last:border-0 last:pb-0">
                  <div className="text-ion">{p.title}</div>
                  <div className="mt-1 flex items-center gap-2 text-sm text-slate">
                    <StatusDot tone="signal" /> {STAGE_LABEL[p.stage]} · updated {formatRelative(p.updatedAt)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Pane>
        <Pane title="Learning profile" aside="Staff only">
          {learning.state === 'awaiting_evidence' ? (
            <EmptyState title="Awaiting evidence">
              No assessments have been recorded for this student yet. This is not a judgement of performance — the assessment engine
              reviews batches of mentorship conversations once they exist.
            </EmptyState>
          ) : (
            <p className="text-sm text-slate">{learning.records} assessment records available.</p>
          )}
        </Pane>
      </div>
    </>
  );
}
