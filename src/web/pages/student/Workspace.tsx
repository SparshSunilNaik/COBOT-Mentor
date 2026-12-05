import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { PROJECT_STAGE_ORDER, STAGE_LABEL, type ProjectStage } from '../../../shared/roles';
import { IntelligenceCore } from '../../components/core/IntelligenceCore';
import { EmptyState, ErrorNotice, Loading, StatusDot } from '../../components/ui';
import { api, formatRelative } from '../../lib/api';

interface Workspace {
  student: { name: string };
  mentor: { name: string; title: string | null } | null;
  reviewNotice: string;
  projects: { id: string; title: string; stage: ProjectStage; updatedAt: number; problemSummary: string; domain: string; difficulty: string }[];
}

interface ProjectView {
  project: { id: string; title: string; stage: ProjectStage; updatedAt: number };
  problem: {
    title: string;
    summary: string;
    description: string;
    domain: string;
    difficulty: string;
    expectedOutcomes: string[];
    constraints: string[];
  } | null;
  memory: { scope: string; objectives: string[]; constraints: string[]; openQuestions: string[]; updatedAt: number | null };
  decisions: { id: string; title: string; detail: string; status: 'proposed' | 'confirmed' | 'revised' | 'rejected'; proposedBy: 'mentor' | 'student' }[];
  milestones: { id: string; title: string; stage: ProjectStage; status: 'planned' | 'in_progress' | 'done'; dueAt: number | null }[];
}

function Section({ title, children, count }: { title: string; children: ReactNode; count?: number }) {
  return (
    <section className="border-b border-line/70 py-5 first:pt-0 last:border-0">
      <h2 className="mb-3 flex items-baseline justify-between text-sm text-slate">
        <span className="type-title text-ion">{title}</span>
        {count !== undefined && <span className="tabular-nums">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

function Bullets({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <p className="text-sm text-slate">{empty}</p>;
  return (
    <ul className="space-y-2 text-sm">
      {items.map((i) => (
        <li key={i} className="flex gap-2.5">
          <span className="mt-[0.7em] h-px w-3 shrink-0 bg-arc/70" aria-hidden />
          <span>{i}</span>
        </li>
      ))}
    </ul>
  );
}

function StageTrack({ stage }: { stage: ProjectStage }) {
  const current = PROJECT_STAGE_ORDER.indexOf(stage);
  return (
    <ol className="flex gap-1" aria-label={`Project stage: ${STAGE_LABEL[stage]}`}>
      {PROJECT_STAGE_ORDER.map((s, i) => (
        <li key={s} className="flex-1" title={STAGE_LABEL[s]}>
          <span className={`block h-1 rounded-full ${i < current ? 'bg-arc/60' : i === current ? 'bg-arc shadow-[0_0_10px_#F2B544]' : 'bg-line-strong'}`} />
          <span className="sr-only">
            {STAGE_LABEL[s]}
            {i === current ? ' (current)' : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}

const DECISION_TONE = { confirmed: 'signal', proposed: 'ember', revised: 'arc', rejected: 'slate' } as const;
const DECISION_LABEL = { confirmed: 'Confirmed by you', proposed: 'Proposed — needs your decision', revised: 'Revised', rejected: 'Rejected' };

export function StudentWorkspace() {
  const ws = useQuery({ queryKey: ['student', 'workspace'], queryFn: () => api<Workspace>('/student/workspace') });
  const [selected, setSelected] = useState<string | null>(null);
  const projectId = selected ?? ws.data?.projects[0]?.id ?? null;
  const project = useQuery({
    queryKey: ['student', 'project', projectId],
    queryFn: () => api<ProjectView>(`/student/projects/${projectId}`),
    enabled: Boolean(projectId),
  });
  const [tab, setTab] = useState<'brief' | 'mentor' | 'memory'>('mentor');

  if (ws.isPending) return <Loading label="Opening your workspace" />;
  if (ws.isError) return <ErrorNotice error={ws.error} onRetry={() => ws.refetch()} />;

  if (ws.data.projects.length === 0) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center py-10 text-center">
        <IntelligenceCore size={280} />
        <h1 className="type-display mt-8 text-3xl">No project yet, {ws.data.student.name.split(' ')[0]}.</h1>
        <p className="mt-3 text-slate">
          {ws.data.mentor
            ? `Your mentor, ${ws.data.mentor.name}, will assign you a problem statement. It will appear here as soon as they do.`
            : 'Your department will assign you a faculty mentor and a problem statement. They will appear here.'}
        </p>
        <p className="mt-8 text-xs text-slate">{ws.data.reviewNotice}</p>
      </div>
    );
  }

  const p = project.data;
  const upcoming = p?.milestones.filter((m) => m.status !== 'done').slice(0, 3) ?? [];

  const left = p && (
    <>
      <Section title="Your brief">
        <h3 className="type-title text-base leading-snug">{p.problem?.title}</h3>
        <p className="mt-2 text-sm text-slate">{p.problem?.summary}</p>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-arc">Read the full brief</summary>
          <p className="mt-2 whitespace-pre-line text-ion/90">{p.problem?.description}</p>
          {p.problem && p.problem.expectedOutcomes.length > 0 && (
            <>
              <p className="mt-3 text-slate">Expected outcomes</p>
              <Bullets items={p.problem.expectedOutcomes} empty="" />
            </>
          )}
        </details>
      </Section>
      <Section title="Roadmap" count={p.milestones.length}>
        {p.milestones.length === 0 ? (
          <p className="text-sm text-slate">You and COBOT will lay out milestones once your scope is agreed.</p>
        ) : (
          <ol className="relative space-y-4 border-l border-line-strong pl-5">
            {p.milestones.map((m) => (
              <li key={m.id} className="relative text-sm">
                <span
                  className={`absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border ${
                    m.status === 'done' ? 'border-arc bg-arc' : m.status === 'in_progress' ? 'border-arc bg-void shadow-[0_0_8px_#F2B544]' : 'border-line-strong bg-void'
                  }`}
                  aria-hidden
                />
                <div className={m.status === 'done' ? 'text-slate line-through decoration-line-strong' : 'text-ion'}>{m.title}</div>
                <div className="text-xs text-slate">
                  {STAGE_LABEL[m.stage]}
                  {m.status === 'in_progress' ? ' · in progress' : ''}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Section>
      <Section title="Conversations">
        <p className="text-sm text-slate">Your conversations with COBOT will be listed here so you can pick up where you left off.</p>
      </Section>
    </>
  );

  const right = p && (
    <>
      <Section title="Agreed scope">
        {p.memory.scope ? <p className="text-sm">{p.memory.scope}</p> : <p className="text-sm text-slate">Not agreed yet. Shape it with COBOT.</p>}
      </Section>
      <Section title="Decisions" count={p.decisions.length}>
        {p.decisions.length === 0 ? (
          <p className="text-sm text-slate">Decisions you confirm will be kept here.</p>
        ) : (
          <ul className="space-y-3">
            {p.decisions.map((d) => (
              <li key={d.id} className="text-sm">
                <div className="text-ion">{d.title}</div>
                <div className="mt-1 flex items-center gap-2 text-xs text-slate">
                  <StatusDot tone={DECISION_TONE[d.status]} />
                  {DECISION_LABEL[d.status]}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Current objectives">
        <Bullets items={p.memory.objectives} empty="No objectives set yet." />
      </Section>
      <Section title="Constraints">
        <Bullets items={p.memory.constraints.length ? p.memory.constraints : (p.problem?.constraints ?? [])} empty="No constraints recorded." />
      </Section>
      <Section title="Open questions">
        <Bullets items={p.memory.openQuestions} empty="No open questions." />
      </Section>
      <Section title="Coming up">
        {upcoming.length ? <Bullets items={upcoming.map((m) => m.title)} empty="" /> : <p className="text-sm text-slate">Nothing scheduled.</p>}
      </Section>
    </>
  );

  const center = (
    <div className="flex h-full flex-col">
      <div className="flex flex-col items-center pt-2">
        <IntelligenceCore size={260} />
        {p && (
          <div className="mt-2 w-full max-w-md text-center">
            <p className="text-sm text-slate">
              Stage: <span className="text-ion">{STAGE_LABEL[p.project.stage]}</span>
            </p>
            <div className="mt-3">
              <StageTrack stage={p.project.stage} />
            </div>
          </div>
        )}
      </div>
      <div className="mt-8 flex-1">
        <EmptyState title="Mentor conversations open in the next build">
          COBOT's conversation engine is being connected. Your brief, roadmap and project memory are already here and will carry into your
          first conversation.
        </EmptyState>
      </div>
      <form className="mt-6" onSubmit={(e) => e.preventDefault()} aria-label="Message COBOT">
        <label htmlFor="composer" className="sr-only">
          Message COBOT
        </label>
        <div className="pane flex items-end gap-3 p-3">
          <textarea
            id="composer"
            rows={2}
            disabled
            className="min-h-12 flex-1 resize-none bg-transparent px-2 py-1 text-sm placeholder:text-slate/70 focus:outline-none"
            placeholder="Ask about your problem, your approach or a concept you're unsure of…"
          />
          <button className="btn btn-primary" disabled>
            Send
          </button>
        </div>
        <p className="mt-2 text-xs text-slate">{ws.data.reviewNotice}</p>
      </form>
    </div>
  );

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-slate">
            {ws.data.mentor ? `Mentor: ${ws.data.mentor.name}` : 'Mentor not assigned yet'}
            {p ? ` · updated ${formatRelative(p.project.updatedAt)}` : ''}
          </p>
          <h1 className="type-display mt-1 text-2xl md:text-3xl">{p?.project.title ?? ws.data.projects[0]!.title}</h1>
        </div>
        {ws.data.projects.length > 1 && (
          <select className="field w-auto" value={projectId ?? ''} onChange={(e) => setSelected(e.target.value)} aria-label="Switch project">
            {ws.data.projects.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {project.isError && <ErrorNotice error={project.error} onRetry={() => project.refetch()} />}
      {project.isPending ? (
        <Loading label="Loading project memory" />
      ) : (
        <>
          {/* Mobile: tabs */}
          <div className="lg:hidden">
            <div role="tablist" aria-label="Workspace sections" className="mb-4 grid grid-cols-3 gap-1 rounded border border-line p-1 text-sm">
              {(['brief', 'mentor', 'memory'] as const).map((t) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={tab === t}
                  className={`rounded py-2 ${tab === t ? 'bg-hull-2 text-arc' : 'text-slate'}`}
                  onClick={() => setTab(t)}
                >
                  {{ brief: 'Brief & roadmap', mentor: 'COBOT', memory: 'Project memory' }[t]}
                </button>
              ))}
            </div>
            <div className="pane p-5" data-tier={tab === 'mentor' ? 'primary' : 'secondary'} role="tabpanel">
              {tab === 'brief' ? left : tab === 'mentor' ? center : right}
            </div>
          </div>
          {/* Desktop: three regions */}
          <div className="hidden gap-6 lg:grid lg:grid-cols-[300px_1fr_320px] xl:grid-cols-[330px_1fr_350px]">
            <aside className="pane max-h-[calc(100dvh-12rem)] overflow-y-auto p-5" aria-label="Brief and roadmap">
              {left}
            </aside>
            <section className="pane p-6" data-tier="primary" aria-label="Conversation with COBOT">
              {center}
            </section>
            <aside className="pane max-h-[calc(100dvh-12rem)] overflow-y-auto p-5" aria-label="Project memory">
              {right}
            </aside>
          </div>
        </>
      )}
      {!p && !project.isPending && <EmptyState title="Project not available" />}
    </div>
  );
}
