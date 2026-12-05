import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ApiRequestError } from '../lib/api';

export function Pane({
  title,
  aside,
  tier = 'secondary',
  className = '',
  children,
  labelledBy,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  tier?: 'primary' | 'secondary';
  className?: string;
  children: ReactNode;
  labelledBy?: string;
}) {
  const id = useId();
  return (
    <section className={`pane p-5 md:p-6 ${className}`} data-tier={tier} aria-labelledby={title ? (labelledBy ?? id) : undefined}>
      {(title || aside) && (
        <header className="mb-4 flex items-baseline justify-between gap-4">
          {title && (
            <h2 id={labelledBy ?? id} className="type-title text-lg text-ion">
              {title}
            </h2>
          )}
          {aside && <div className="text-sm text-slate">{aside}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Readout({ value, label, tone = 'ion' }: { value: ReactNode; label: string; tone?: 'ion' | 'arc' | 'signal' | 'ember' }) {
  const color = { ion: 'text-ion', arc: 'text-arc', signal: 'text-signal', ember: 'text-ember' }[tone];
  return (
    <div className="min-w-0">
      <div className={`type-readout text-4xl md:text-5xl ${color}`}>{value}</div>
      <div className="mt-2 text-sm text-slate">{label}</div>
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded border border-dashed border-line-strong px-5 py-8 text-center">
      <p className="type-title text-ion">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-prose text-sm text-slate">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorNotice({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message =
    error instanceof ApiRequestError ? error.message : 'Something went wrong while loading this view. Try again in a moment.';
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-fault/40 bg-fault/5 px-4 py-3 text-sm">
      <span className="text-ion">{message}</span>
      {onRetry && (
        <button className="btn btn-quiet text-sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 py-6 text-sm text-slate" role="status">
      <span className="relative inline-flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-arc opacity-60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-arc" />
      </span>
      {label}…
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | undefined;
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm text-ion">
        {label}
      </label>
      {children({ id, 'aria-invalid': Boolean(error), ...(describedBy ? { 'aria-describedby': describedBy } : {}) })}
      {error ? (
        <p id={`${id}-err`} className="text-sm text-fault">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-slate">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Side drawer used for create/assign flows. Traps initial focus and closes on Escape. */
export function Drawer({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus();
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={title}>
          <motion.div className="absolute inset-0 bg-void/70" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            ref={panel}
            className="pane absolute inset-y-0 right-0 flex w-full max-w-xl flex-col overflow-y-auto rounded-none border-y-0 border-r-0 p-6 md:p-8"
            data-tier="primary"
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.2, 0.7, 0.1, 1] }}
          >
            <div className="mb-6 flex items-center justify-between">
              <h2 className="type-title text-xl">{title}</h2>
              <button className="btn btn-quiet px-3 py-1.5 text-sm" onClick={onClose}>
                Close
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function StatusDot({ tone }: { tone: 'signal' | 'arc' | 'slate' | 'fault' | 'ember' }) {
  const color = { signal: 'bg-signal', arc: 'bg-arc', slate: 'bg-slate', fault: 'bg-fault', ember: 'bg-ember' }[tone];
  return <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${color}`} aria-hidden />;
}

export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiRequestError) || !Array.isArray(error.details)) return {};
  const out: Record<string, string> = {};
  for (const d of error.details as { path: string; message: string }[]) out[d.path.split('.')[0] ?? d.path] ??= d.message;
  return out;
}
