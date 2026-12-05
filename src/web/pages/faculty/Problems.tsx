import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { ProblemCard } from '../../components/ProblemCard';
import { Drawer, EmptyState, ErrorNotice, Field, fieldErrors, Loading } from '../../components/ui';
import { api, ApiRequestError } from '../../lib/api';
import type { Page, Problem, StudentRow } from '../../lib/types';

export function FacultyProblems() {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState<Problem | null>(null);
  const list = useQuery({ queryKey: ['faculty', 'problems'], queryFn: () => api<{ items: Problem[] }>('/faculty/problems') });
  const publish = useMutation({
    mutationFn: (id: string) => api(`/faculty/problems/${id}`, { method: 'PATCH', body: { status: 'published' } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['faculty'] }),
  });

  return (
    <>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="type-display text-3xl md:text-4xl">Problem statements</h1>
          <p className="mt-2 text-slate">Write a brief, publish it, then assign it to your students.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          New problem statement
        </button>
      </div>
      {publish.isError && <ErrorNotice error={publish.error} />}
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNotice error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No problem statements yet" action={<button className="btn btn-primary" onClick={() => setCreating(true)}>Write your first brief</button>}>
          A problem statement describes what the student must solve. COBOT uses it to guide their thinking.
        </EmptyState>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {list.data.items.map((p) => (
            <ProblemCard
              key={p.id}
              problem={p}
              actions={
                p.status === 'draft' ? (
                  <button className="btn btn-quiet px-3 py-1.5 text-sm" onClick={() => publish.mutate(p.id)} disabled={publish.isPending}>
                    Publish
                  </button>
                ) : p.status === 'published' ? (
                  <button className="btn btn-primary px-3 py-1.5 text-sm" onClick={() => setAssigning(p)}>
                    Assign to students
                  </button>
                ) : null
              }
            />
          ))}
        </div>
      )}
      <CreateProblemDrawer open={creating} onClose={() => setCreating(false)} />
      <AssignDrawer problem={assigning} onClose={() => setAssigning(null)} />
    </>
  );
}

const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

function CreateProblemDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const empty = { title: '', summary: '', description: '', domain: '', difficulty: 'intermediate', outcomes: '', constraints: '' };
  const [f, setF] = useState(empty);
  const create = useMutation({
    mutationFn: (status: 'draft' | 'published') =>
      api<Problem>('/faculty/problems', {
        method: 'POST',
        body: {
          title: f.title,
          summary: f.summary,
          description: f.description,
          domain: f.domain,
          difficulty: f.difficulty,
          expectedOutcomes: lines(f.outcomes),
          constraints: lines(f.constraints),
          status,
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['faculty'] });
      setF(empty);
      onClose();
    },
  });
  const errors = fieldErrors(create.error);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate('published');
  };

  return (
    <Drawer open={open} onClose={onClose} title="New problem statement">
      <form className="space-y-5" onSubmit={submit} noValidate>
        <Field label="Title" error={errors.title}>{(p) => <input {...p} className="field" value={f.title} onChange={set('title')} />}</Field>
        <Field label="One-paragraph summary" hint="What students see first. 20–400 characters." error={errors.summary}>
          {(p) => <textarea {...p} className="field min-h-20" value={f.summary} onChange={set('summary')} />}
        </Field>
        <Field label="Full brief" hint="The problem, its context and what a good solution must demonstrate." error={errors.description}>
          {(p) => <textarea {...p} className="field min-h-40" value={f.description} onChange={set('description')} />}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Domain" hint="e.g. Internet of Things" error={errors.domain}>
            {(p) => <input {...p} className="field" value={f.domain} onChange={set('domain')} />}
          </Field>
          <Field label="Difficulty" error={errors.difficulty}>
            {(p) => (
              <select {...p} className="field" value={f.difficulty} onChange={set('difficulty')}>
                <option value="foundational">Foundational</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
              </select>
            )}
          </Field>
        </div>
        <Field label="Expected outcomes" hint="One per line." error={errors.expectedOutcomes}>
          {(p) => <textarea {...p} className="field min-h-24" value={f.outcomes} onChange={set('outcomes')} />}
        </Field>
        <Field label="Constraints" hint="One per line." error={errors.constraints}>
          {(p) => <textarea {...p} className="field min-h-20" value={f.constraints} onChange={set('constraints')} />}
        </Field>
        {create.error && !Object.keys(errors).length && (
          <p role="alert" className="text-sm text-fault">
            {create.error instanceof ApiRequestError ? create.error.message : 'Could not save the problem statement.'}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button className="btn btn-primary" type="submit" disabled={create.isPending}>
            Publish
          </button>
          <button className="btn btn-quiet" type="button" onClick={() => create.mutate('draft')} disabled={create.isPending}>
            Save as draft
          </button>
        </div>
      </form>
    </Drawer>
  );
}

function AssignDrawer({ problem, onClose }: { problem: Problem | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string[]>([]);
  const students = useQuery({
    queryKey: ['faculty', 'students', 'assignable'],
    queryFn: () => api<Page<StudentRow>>('/faculty/students?limit=50'),
    enabled: Boolean(problem),
  });
  const assign = useMutation({
    mutationFn: () => api<{ created: unknown[]; skipped: string[] }>(`/faculty/problems/${problem!.id}/assign`, { method: 'POST', body: { studentIds: selected } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['faculty'] });
      setSelected([]);
      onClose();
    },
  });
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <Drawer open={Boolean(problem)} onClose={onClose} title="Assign to students">
      {problem && <p className="mb-5 text-sm text-slate">{problem.title}</p>}
      {students.isPending ? (
        <Loading />
      ) : students.isError ? (
        <ErrorNotice error={students.error} />
      ) : students.data.items.length === 0 ? (
        <EmptyState title="No students to assign">Your head of department assigns students to you first.</EmptyState>
      ) : (
        <fieldset>
          <legend className="mb-3 text-sm text-ion">Choose students</legend>
          <ul className="space-y-1">
            {students.data.items.map((s) => (
              <li key={s.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded px-2 py-2 hover:bg-hull-2">
                  <input type="checkbox" className="h-4 w-4 accent-[#F2B544]" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} />
                  <span className="flex-1 text-ion">{s.name}</span>
                  <span className="text-xs text-slate">{s.latestProject ? 'Has a project' : 'No project yet'}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      {assign.isError && (
        <div className="mt-4">
          <ErrorNotice error={assign.error} />
        </div>
      )}
      <button className="btn btn-primary mt-6" disabled={!selected.length || assign.isPending} onClick={() => assign.mutate()}>
        {assign.isPending ? 'Assigning…' : `Assign to ${selected.length || ''} student${selected.length === 1 ? '' : 's'}`}
      </button>
    </Drawer>
  );
}
