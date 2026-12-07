import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { CoreState } from '../../components/core/IntelligenceCore';
import { StatusDot } from '../../components/ui';
import { api, ApiRequestError, formatRelative } from '../../lib/api';

export interface ConversationSummary {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: number;
}

export interface ChatMessage {
  id: string;
  seq: number;
  sender: 'student' | 'mentor' | 'system';
  content: string;
  createdAt: number;
}

interface MessagesPage {
  conversation: { id: string; title: string; projectId: string; messageCount: number };
  items: ChatMessage[];
  hasMore: boolean;
}

interface SendResult {
  messages: ChatMessage[];
  proposedDecisions: { id: string; title: string }[];
  outcome: 'answered' | 'guarded' | 'withheld';
}

export interface MentorStatus {
  available: boolean;
  state: 'ready' | 'busy' | 'offline';
}

const MAX_CHARS = 4000;

export function useMentorStatus() {
  return useQuery({
    queryKey: ['student', 'mentor-status'],
    queryFn: () => api<MentorStatus>('/student/mentor-status'),
    refetchInterval: 60_000,
  });
}

// Links in mentor replies open in a new tab without access to this window.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer nofollow');
  }
});

/** Mentor text is Markdown from the model: rendered, then sanitised (no raw HTML, scripts or event handlers survive). */
function Markdown({ text }: { text: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(text, { async: false, gfm: true, breaks: true }) as string;
    return DOMPurify.sanitize(raw, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'img', 'iframe', 'form', 'input'],
      FORBID_ATTR: ['style'],
      // Only web and mail links; never javascript:, data: or relative paths that could act on COBOT itself.
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
    });
  }, [text]);
  return <div className="cobot-prose" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function ConversationList({
  projectId,
  activeId,
  onSelect,
}: {
  projectId: string;
  activeId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['student', 'conversations', projectId],
    queryFn: () => api<{ items: ConversationSummary[] }>(`/student/projects/${projectId}/conversations`),
  });
  const create = useMutation({
    mutationFn: () => api<{ conversation: ConversationSummary }>(`/student/projects/${projectId}/conversations`, { method: 'POST', body: {} }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['student', 'conversations', projectId] });
      onSelect(r.conversation.id);
    },
  });

  return (
    <div>
      <button className="btn btn-quiet w-full py-2 text-sm" onClick={() => create.mutate()} disabled={create.isPending}>
        {create.isPending ? 'Starting…' : 'New conversation'}
      </button>
      {list.isPending ? (
        <p className="mt-3 text-sm text-slate">Loading conversations…</p>
      ) : list.isError ? (
        <p className="mt-3 text-sm text-slate">Conversations could not be loaded.</p>
      ) : list.data.items.length === 0 ? (
        <p className="mt-3 text-sm text-slate">No conversations yet. Ask COBOT anything about your project to begin.</p>
      ) : (
        <ul className="mt-3 space-y-1" aria-label="Your conversations">
          {list.data.items.map((c) => (
            <li key={c.id}>
              <button
                className={`w-full rounded px-3 py-2 text-left text-sm transition-colors ${
                  c.id === activeId ? 'bg-hull-2 text-arc' : 'text-ion hover:bg-hull-2/60'
                }`}
                aria-current={c.id === activeId ? 'true' : undefined}
                onClick={() => onSelect(c.id)}
              >
                <span className="block truncate">{c.title}</span>
                <span className="text-xs text-slate">
                  {c.messageCount} messages · {formatRelative(c.updatedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function errorText(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  return 'COBOT could not be reached. Your message was not sent.';
}

export function MentorThread({
  projectId,
  conversationId,
  onConversation,
  onCoreState,
  reviewNotice,
}: {
  projectId: string;
  conversationId: string | null;
  onConversation: (id: string) => void;
  onCoreState: (s: CoreState) => void;
  reviewNotice: string;
}) {
  const qc = useQueryClient();
  const status = useMentorStatus();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [older, setOlder] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  const page = useQuery({
    queryKey: ['student', 'messages', conversationId],
    queryFn: () => api<MessagesPage>(`/student/conversations/${conversationId}/messages?limit=50`),
    enabled: Boolean(conversationId),
  });

  useEffect(() => {
    setOlder([]);
    setError(null);
  }, [conversationId]);
  useEffect(() => {
    if (page.data) setHasOlder(page.data.hasMore);
  }, [page.data]);

  const send = useMutation({
    mutationFn: async (content: string) => {
      let id = conversationId;
      if (!id) {
        const created = await api<{ conversation: ConversationSummary }>(`/student/projects/${projectId}/conversations`, {
          method: 'POST',
          body: {},
        });
        id = created.conversation.id;
        onConversation(id);
      }
      abort.current = new AbortController();
      const result = await api<SendResult>(`/student/conversations/${id}/messages`, {
        method: 'POST',
        body: { content },
        signal: abort.current.signal,
      });
      return { id, result };
    },
    onMutate: () => {
      setError(null);
      onCoreState('processing');
    },
    onSuccess: ({ id, result }) => {
      setDraft('');
      qc.setQueryData<MessagesPage>(['student', 'messages', id], (prev) =>
        prev
          ? {
              ...prev,
              items: [...prev.items, ...result.messages],
              conversation: { ...prev.conversation, messageCount: prev.conversation.messageCount + 2 },
            }
          : prev,
      );
      void qc.invalidateQueries({ queryKey: ['student', 'messages', id] });
      void qc.invalidateQueries({ queryKey: ['student', 'conversations', projectId] });
      if (result.proposedDecisions.length) void qc.invalidateQueries({ queryKey: ['student', 'project', projectId] });
      onCoreState('responding');
      window.setTimeout(() => onCoreState('idle'), 1400);
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.code === 'network' && abort.current?.signal.aborted) {
        setError('Stopped. Your message was not sent.');
        onCoreState('idle');
        return;
      }
      setError(errorText(err));
      onCoreState('error');
      void qc.invalidateQueries({ queryKey: ['student', 'mentor-status'] });
    },
  });

  const loadOlder = useMutation({
    mutationFn: () => {
      const first = (older[0] ?? page.data?.items[0])?.seq ?? 1;
      return api<MessagesPage>(`/student/conversations/${conversationId}/messages?limit=50&before=${first}`);
    },
    onSuccess: (r) => {
      setOlder((o) => [...r.items, ...o]);
      setHasOlder(r.hasMore);
    },
  });

  const messages = [...older, ...(page.data?.items ?? [])];
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, send.isPending]);

  const offline = status.data && !status.data.available;
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const content = draft.trim();
    if (!content || send.isPending || content.length > MAX_CHARS) return;
    send.mutate(content);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-[12rem] flex-1 space-y-4 overflow-y-auto pr-1 lg:max-h-[calc(100dvh-34rem)]"
        aria-live="polite"
        aria-busy={send.isPending}
      >
        {hasOlder && (
          <div className="text-center">
            <button className="btn btn-quiet px-3 py-1 text-xs" onClick={() => loadOlder.mutate()} disabled={loadOlder.isPending}>
              {loadOlder.isPending ? 'Loading…' : 'Show earlier messages'}
            </button>
          </div>
        )}
        {conversationId && page.isPending && <p className="text-center text-sm text-slate">Loading conversation…</p>}
        {!conversationId && (
          <p className="mx-auto max-w-prose text-center text-sm text-slate">
            Ask about your problem, compare approaches, shape your scope or talk through a bug. COBOT guides your thinking; it will not write your
            project for you.
          </p>
        )}
        {messages.map((m) =>
          m.sender === 'student' ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap rounded border border-line-strong bg-hull-2/70 px-4 py-2.5 text-sm">{m.content}</div>
            </div>
          ) : m.sender === 'mentor' ? (
            <div key={m.id} className="max-w-[92%] text-sm" data-sender="mentor">
              <div className="mb-1 text-xs text-arc">COBOT</div>
              <Markdown text={m.content} />
            </div>
          ) : (
            <div
              key={m.id}
              className="flex items-start gap-2 rounded border border-dashed border-line-strong px-3 py-2 text-xs text-slate"
              data-sender="system"
            >
              <StatusDot tone="ember" />
              <span>{m.content}</span>
            </div>
          ),
        )}
        {send.isPending && (
          <div className="flex items-center gap-3 text-sm text-slate">
            <span>COBOT is thinking…</span>
            <button className="btn btn-quiet px-2 py-0.5 text-xs" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded border border-fault/50 px-3 py-2 text-sm text-ion">
          {error}
        </p>
      )}
      {offline && !error && (
        <p className="mt-3 flex items-center gap-2 text-sm text-slate" role="status">
          <StatusDot tone="slate" /> COBOT is offline right now. You can still read past conversations and update your project memory.
        </p>
      )}

      <form className="mt-4" onSubmit={submit} aria-label="Message COBOT">
        <label htmlFor="composer" className="sr-only">
          Message COBOT
        </label>
        <div className="pane flex items-end gap-3 p-3">
          <textarea
            id="composer"
            rows={2}
            value={draft}
            maxLength={MAX_CHARS}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            disabled={send.isPending}
            className="min-h-12 flex-1 resize-none bg-transparent px-2 py-1 text-sm placeholder:text-slate/70 focus:outline-none"
            placeholder="Ask about your problem, your approach or a concept you're unsure of…"
          />
          <button className="btn btn-primary" disabled={send.isPending || !draft.trim() || Boolean(offline)}>
            Send
          </button>
        </div>
        <p className="mt-2 flex justify-between gap-4 text-xs text-slate">
          <span>{reviewNotice}</span>
          {draft.length > MAX_CHARS - 400 && <span className="tabular-nums">{MAX_CHARS - draft.length} left</span>}
        </p>
      </form>
    </div>
  );
}
