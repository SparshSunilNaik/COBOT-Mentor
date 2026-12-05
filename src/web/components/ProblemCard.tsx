import type { ReactNode } from 'react';
import type { Problem } from '../lib/types';
import { StatusDot } from './ui';

const STATUS: Record<Problem['status'], { label: string; tone: 'signal' | 'slate' | 'ember' }> = {
  published: { label: 'Published', tone: 'signal' },
  draft: { label: 'Draft', tone: 'ember' },
  archived: { label: 'Archived', tone: 'slate' },
};

export function ProblemCard({ problem, byline, actions }: { problem: Problem; byline?: string | undefined; actions?: ReactNode }) {
  const s = STATUS[problem.status];
  return (
    <article className="pane flex flex-col p-5 md:p-6" data-tier={problem.status === 'published' ? 'primary' : 'secondary'}>
      <div className="flex items-center justify-between gap-3 text-xs text-slate">
        <span className="inline-flex items-center gap-2">
          <StatusDot tone={s.tone} />
          {s.label}
        </span>
        <span>
          {problem.domain} · {problem.difficulty}
        </span>
      </div>
      <h3 className="type-title mt-3 text-lg leading-snug text-ion">{problem.title}</h3>
      <p className="mt-2 text-sm text-slate">{problem.summary}</p>
      {problem.expectedOutcomes.length > 0 && (
        <ul className="mt-4 space-y-1 text-sm text-ion/90">
          {problem.expectedOutcomes.slice(0, 3).map((o) => (
            <li key={o} className="flex gap-2">
              <span className="mt-2 h-px w-3 shrink-0 bg-arc" aria-hidden />
              {o}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5 text-xs text-slate">
        <span>
          {byline ? `${byline}` : null}
          {problem.assignedCount !== undefined ? `${problem.assignedCount} assigned` : null}
        </span>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
    </article>
  );
}
