import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Drawer, EmptyState, ErrorNotice, Field, fieldErrors, Loading, Pane } from '../../components/ui';
import { api, ApiRequestError, formatRelative } from '../../lib/api';
import type { FacultyRow } from '../../lib/types';

export function HodFaculty() {
  const [open, setOpen] = useState(false);
  const list = useQuery({ queryKey: ['hod', 'faculty'], queryFn: () => api<{ items: FacultyRow[] }>('/hod/faculty') });

  return (
    <>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="type-display text-3xl md:text-4xl">Faculty</h1>
          <p className="mt-2 text-slate">Mentors in your department and the students they guide.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setOpen(true)}>
          Add faculty member
        </button>
      </div>

      <Pane tier="primary">
        {list.isPending ? (
          <Loading />
        ) : list.isError ? (
          <ErrorNotice error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState title="No faculty yet">Add a faculty member to begin assigning students.</EmptyState>
        ) : (
          <div className="-mx-2 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-slate">
                  <th scope="col" className="border-b border-line px-2 py-2 font-normal">Name</th>
                  <th scope="col" className="border-b border-line px-2 py-2 text-right font-normal">Students</th>
                  <th scope="col" className="border-b border-line px-2 py-2 text-right font-normal">Projects</th>
                  <th scope="col" className="border-b border-line px-2 py-2 text-right font-normal">Published briefs</th>
                  <th scope="col" className="border-b border-line px-2 py-2 text-right font-normal">Last active</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((f) => (
                  <tr key={f.id}>
                    <td className="border-b border-line/60 px-2 py-3">
                      <Link to={`/command/faculty/${f.id}`} className="text-ion hover:text-arc">
                        {f.name}
                      </Link>
                      <div className="text-xs text-slate">{f.title ?? f.email}</div>
                    </td>
                    <td className="border-b border-line/60 px-2 py-3 text-right tabular-nums">{f.studentCount}</td>
                    <td className="border-b border-line/60 px-2 py-3 text-right tabular-nums">{f.projectCount}</td>
                    <td className="border-b border-line/60 px-2 py-3 text-right tabular-nums">{f.publishedProblems}</td>
                    <td className="border-b border-line/60 px-2 py-3 text-right text-slate">{formatRelative(f.lastLoginAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Pane>
      <CreateAccountDrawer role="faculty" open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function CreateAccountDrawer({ role, open, onClose }: { role: 'faculty' | 'student'; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: '', email: '', title: '', rollNumber: '', cohort: '', password: '' });
  const create = useMutation({
    mutationFn: () => {
      const body =
        role === 'faculty'
          ? { name: form.name, email: form.email, password: form.password, ...(form.title ? { title: form.title } : {}) }
          : { name: form.name, email: form.email, password: form.password, rollNumber: form.rollNumber, ...(form.cohort ? { cohort: form.cohort } : {}) };
      return api(`/hod/${role === 'faculty' ? 'faculty' : 'students'}`, { method: 'POST', body });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['hod'] });
      setForm({ name: '', email: '', title: '', rollNumber: '', cohort: '', password: '' });
      onClose();
    },
  });
  const errors = fieldErrors(create.error);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Drawer open={open} onClose={onClose} title={role === 'faculty' ? 'Add faculty member' : 'Add student'}>
      <form className="space-y-5" onSubmit={submit} noValidate>
        <Field label="Full name" error={errors.name}>{(p) => <input {...p} className="field" value={form.name} onChange={set('name')} />}</Field>
        <Field label="Email" error={errors.email}>{(p) => <input {...p} className="field" type="email" value={form.email} onChange={set('email')} />}</Field>
        {role === 'faculty' ? (
          <Field label="Title" hint="Optional, e.g. Assistant Professor" error={errors.title}>
            {(p) => <input {...p} className="field" value={form.title} onChange={set('title')} />}
          </Field>
        ) : (
          <>
            <Field label="Roll number" error={errors.rollNumber}>{(p) => <input {...p} className="field" value={form.rollNumber} onChange={set('rollNumber')} />}</Field>
            <Field label="Cohort" hint="Optional, e.g. 2025-26 final year" error={errors.cohort}>
              {(p) => <input {...p} className="field" value={form.cohort} onChange={set('cohort')} />}
            </Field>
          </>
        )}
        <Field label="Temporary password" hint="At least 12 characters. Share it privately; it can be changed later." error={errors.password}>
          {(p) => <input {...p} className="field" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} />}
        </Field>
        {create.error && !Object.keys(errors).length && (
          <p role="alert" className="text-sm text-fault">
            {create.error instanceof ApiRequestError ? create.error.message : 'Could not create the account.'}
          </p>
        )}
        <button className="btn btn-primary" type="submit" disabled={create.isPending}>
          {create.isPending ? 'Creating…' : role === 'faculty' ? 'Add faculty member' : 'Add student'}
        </button>
      </form>
    </Drawer>
  );
}
