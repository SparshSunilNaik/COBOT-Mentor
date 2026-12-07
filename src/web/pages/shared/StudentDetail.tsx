import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { STAGE_LABEL } from '../../../shared/roles';
import { LearningProfilePane } from '../../components/learning';
import { Drawer, EmptyState, ErrorNotice, Loading, Pane, StatusDot } from '../../components/ui';
import { api, formatRelative } from '../../lib/api';
import type { StaffStudentDetail } from '../../lib/types';

interface StaffConversation {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: number;
  projectTitle: string;
}

interface Transcript {
  conversation: { id: string; title: string; projectTitle: string; messageCount: number };
  items: { id: string; seq: number; sender: 'student' | 'mentor' | 'system'; content: string; createdAt: number }[];
  hasMore: boolean;
}

const SENDER = { student: 'Student', mentor: 'COBOT', system: 'System notice' } as const;

/** Read-only transcript. Opening it is recorded in the audit log. */
function TranscriptView({ scope, studentId, conversationId }: { scope: 'hod' | 'faculty'; studentId: string; conversationId: string }) {
  const q = useQuery({
    queryKey: [scope, 'transcript', conversationId],
    queryFn: () => api<Transcript>(`/${scope}/students/${studentId}/conversations/${conversationId}?limit=100`),
  });
  if (q.isPending) return <Loading label="Loading transcript" />;
  if (q.isError) return <ErrorNotice error={q.error} />;
  return (
    <div className="space-y-4 text-sm">
      <p className="text-slate">
        {q.data.conversation.projectTitle} · {q.data.conversation.messageCount} messages{q.data.hasMore ? ' (latest 100 shown)' : ''}. Your access is
        recorded in the audit log.
      </p>
      <ol className="space-y-3">
        {q.data.items.map((m) => (
          <li key={m.id} className="border-b border-line/60 pb-3 last:border-0">
            <div className={`mb-1 text-xs ${m.sender === 'mentor' ? 'text-arc' : m.sender === 'system' ? 'text-ember' : 'text-signal'}`}>
              {SENDER[m.sender]} · {new Date(m.createdAt).toLocaleString()}
            </div>
            <p className="whitespace-pre-wrap text-ion">{m.content}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ConversationsPane({ scope, studentId }: { scope: 'hod' | 'faculty'; studentId: string }) {
  const [open, setOpen] = useState<StaffConversation | null>(null);
  const q = useQuery({
    queryKey: [scope, 'student-conversations', studentId],
    queryFn: () => api<{ items: StaffConversation[] }>(`/${scope}/students/${studentId}/conversations`),
  });
  return (
    <>
      <Pane title="Mentoring conversations" className="lg:col-span-2" aside="Opening a transcript is audited">
        {q.isPending ? (
          <Loading label="Loading conversations" />
        ) : q.isError ? (
          <ErrorNotice error={q.error} onRetry={() => q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState title="No conversations yet">The student has not talked to COBOT yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-line/60">
            {q.data.items.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                <div className="min-w-0">
                  <div className="truncate text-ion">{c.title}</div>
                  <div className="text-xs text-slate">
                    {c.projectTitle} · {c.messageCount} messages · {formatRelative(c.updatedAt)}
                  </div>
                </div>
                <button className="btn btn-quiet shrink-0 px-3 py-1.5 text-sm" onClick={() => setOpen(c)}>
                  Read transcript
                </button>
              </li>
            ))}
          </ul>
        )}
      </Pane>
      <Drawer open={Boolean(open)} onClose={() => setOpen(null)} title={open?.title ?? 'Transcript'}>
        {open && <TranscriptView scope={scope} studentId={studentId} conversationId={open.id} />}
      </Drawer>
    </>
  );
}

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
        <Pane title="Learning records" aside="Staff only">
          {learning.state === 'awaiting_evidence' ? (
            <EmptyState title="Awaiting evidence">
              No assessments yet. This is not a judgement of performance: reviews start once there are enough mentoring conversations.
            </EmptyState>
          ) : (
            <p className="text-sm text-slate">
              {learning.records} assessment records{learning.lastAssessedAt ? `, latest ${formatRelative(learning.lastAssessedAt)}` : ''}. The trajectory
              below is built only from these records.
            </p>
          )}
        </Pane>
        <LearningProfilePane scope={scope} studentId={student.id} />
        <ConversationsPane scope={scope} studentId={student.id} />
      </div>
    </>
  );
}
