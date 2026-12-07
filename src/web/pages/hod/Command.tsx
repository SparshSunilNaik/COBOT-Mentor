import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Hero } from '../../components/Hero';
import { StageDistribution } from '../../components/StageDistribution';
import { EmptyState, ErrorNotice, Loading, Pane, Readout, StatusDot } from '../../components/ui';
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

interface AiStatus {
  state: 'ready' | 'unconfigured' | 'unreachable' | 'model_missing';
  version: string | null;
  mentorModel: { name: string | null; available: boolean };
  assessmentModel: { name: string | null; available: boolean };
  configurationError: string | null;
  load: { active: number; waiting: number };
  today: { usage: { purpose: string; requests: number; tokens: number }[]; failures: { status: string; n: number }[] };
  assessmentQueue: { status: string; n: number }[];
}

const AI_STATE: Record<AiStatus['state'], { label: string; tone: 'signal' | 'ember' | 'fault' | 'slate'; help: string }> = {
  ready: { label: 'Online', tone: 'signal', help: 'Students can talk to COBOT.' },
  unconfigured: { label: 'Not configured', tone: 'slate', help: 'Set OLLAMA_BASE_URL and OLLAMA_MENTOR_MODEL in the server environment.' },
  unreachable: { label: 'Unreachable', tone: 'fault', help: 'The model server is not responding. Check that Ollama is running on the workstation.' },
  model_missing: { label: 'Model missing', tone: 'ember', help: 'The configured mentor model is not installed on the model server.' },
};

/** Mentor model server status (no network addresses are ever sent to the browser). */
function MentorServerPane() {
  const q = useQuery({ queryKey: ['hod', 'ai-status'], queryFn: () => api<AiStatus>('/hod/ai-status'), refetchInterval: 60_000 });
  const s = q.data;
  const st = s ? AI_STATE[s.state] : null;
  const used = (purpose: string) => s?.today.usage.find((u) => u.purpose === purpose)?.requests ?? 0;
  return (
    <Pane title="Mentor model server" aside={s?.version ? `Ollama ${s.version}` : undefined}>
      {q.isPending ? (
        <Loading label="Checking the model server" />
      ) : q.isError || !s || !st ? (
        <ErrorNotice error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-4 text-sm">
          <p className="flex items-center gap-2">
            <StatusDot tone={st.tone} /> <span className="text-ion">{st.label}</span>
            <span className="text-slate">— {s.configurationError ?? st.help}</span>
          </p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
            <dt className="text-slate">Mentor model</dt>
            <dd className="text-ion">
              {s.mentorModel.name ?? 'not set'} {s.mentorModel.name && !s.mentorModel.available ? '(not installed)' : ''}
            </dd>
            <dt className="text-slate">Assessment model</dt>
            <dd className="text-ion">
              {s.assessmentModel.name ?? 'not set'} {s.assessmentModel.name && !s.assessmentModel.available ? '(not installed)' : ''}
            </dd>
            <dt className="text-slate">Mentor replies today</dt>
            <dd className="tabular-nums text-ion">{used('mentor')}</dd>
            <dt className="text-slate">In progress / waiting</dt>
            <dd className="tabular-nums text-ion">
              {s.load.active} / {s.load.waiting}
            </dd>
            <dt className="text-slate">Failed requests today</dt>
            <dd className="tabular-nums text-ion">{s.today.failures.reduce((a, f) => a + f.n, 0)}</dd>
          </dl>
        </div>
      )}
    </Pane>
  );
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

        <Pane
          title="Faculty load"
          aside={
            <Link to="/command/faculty" className="hover:text-arc">
              Manage faculty
            </Link>
          }
        >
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

        <MentorServerPane />

        <Pane title="Learning analytics">
          <EmptyState title="No assessed evidence yet">
            Learning trajectories appear after COBOT's assessment engine has reviewed enough mentorship conversations. Until then, nothing is
            estimated — an empty chart here means no evidence, not low performance.
          </EmptyState>
        </Pane>
      </div>
    </>
  );
}
