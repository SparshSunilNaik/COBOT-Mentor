import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Deterministic stand-in for the Ollama REST API (/api/version, /api/tags, /api/chat with NDJSON streaming).
 * Used by automated tests and the e2e server. It is NOT a model: replies are fixed templates, so tests never depend
 * on real inference. Real inference is checked separately by `npm run smoke:ollama`.
 */

export interface ChatBody {
  model: string;
  messages: { role: string; content: string }[];
  stream?: boolean;
  format?: Record<string, unknown>;
  options?: Record<string, unknown>;
  tools?: unknown;
  keep_alive?: string;
}

export interface MockReply {
  content?: string;
  /** Split content into this many stream chunks (default 3). */
  chunks?: number;
  delayMs?: number;
  firstTokenDelayMs?: number;
  status?: number;
  error?: string;
  /** Stream an `{"error": ...}` event after the first chunk. */
  streamError?: string;
  /** Close the connection after N chunks without a done event. */
  dropAfterChunks?: number;
  /** Write a non-JSON line into the stream. */
  malformed?: boolean;
  promptTokens?: number;
  outputTokens?: number;
}

export type ChatHandler = (body: ChatBody, callIndex: number) => MockReply;

export interface MockOllama {
  url: string;
  models: string[];
  requests: ChatBody[];
  setChat(handler: ChatHandler | null): void;
  /** Queue replies for the next calls (falls back to the handler afterwards). */
  queue(...replies: MockReply[]): void;
  /** Clears queued replies, recorded requests and the custom handler. */
  reset(): void;
  close(): Promise<void>;
}

const lastUser = (b: ChatBody) => [...b.messages].reverse().find((m) => m.role === 'user')?.content ?? '';

/** Default deterministic behaviour: mentor JSON, assessment JSON, or plain summary text depending on the request. */
export const defaultChat: ChatHandler = (body) => {
  const props = (body.format as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
  if ('dimensions' in props) {
    const seqs = [...lastUser(body).matchAll(/\[(\d+)\] STUDENT/g)].map((m) => Number(m[1]));
    return {
      content: JSON.stringify({
        dimensions: [
          { dimension: 'problem_decomposition', evidenceStatus: 'sufficient', rubricLevel: 2, rationale: 'Mock rationale: splits the work into sensing and reporting.', confidence: 0.6, evidenceSeqs: seqs.slice(0, 2) },
          { dimension: 'reflection', evidenceStatus: 'insufficient', rubricLevel: null, rationale: 'Mock rationale: no reflection yet.', confidence: 0.3, evidenceSeqs: [] },
        ],
      }),
    };
  }
  if ('reply' in props) {
    const q = lastUser(body).replace(/\s+/g, ' ').slice(0, 60);
    const decide = /\bdecid|\bdecision/i.test(lastUser(body));
    return {
      content: JSON.stringify({
        reply: `Mock mentor reply about "${q}". What have you tried so far, and which constraint matters most?`,
        proposedDecisions: decide ? [{ title: 'Use MQTT for sensor telemetry', detail: 'Lightweight publish/subscribe fits low-power nodes.' }] : [],
      }),
    };
  }
  return { content: 'Mock summary: the student discussed sensors, scope and data transport.' };
};

export async function startMockOllama(opts: { models?: string[]; chat?: ChatHandler } = {}): Promise<MockOllama> {
  const state = {
    models: opts.models ?? ['mentor-mock:latest', 'assessor-mock:latest'],
    handler: opts.chat ?? defaultChat,
    queued: [] as MockReply[],
    requests: [] as ChatBody[],
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const server: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && req.url === '/api/version') return send(200, { version: '0.0.0-mock' });
    if (req.method === 'GET' && req.url === '/api/tags') return send(200, { models: state.models.map((name) => ({ name, model: name })) });
    if (req.method !== 'POST' || req.url !== '/api/chat') return send(404, { error: 'not found' });

    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw) as ChatBody;
    const index = state.requests.push(body) - 1;
    const has = state.models.some((m) => m === body.model || m === `${body.model}:latest`);
    if (!has) return send(404, { error: `model "${body.model}" not found, try pulling it first` });

    const reply = state.queued.shift() ?? state.handler(body, index);
    if (reply.status) return send(reply.status, { error: reply.error ?? 'mock failure' });

    let closed = false;
    res.on('close', () => (closed = true));
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    if (reply.firstTokenDelayMs) await sleep(reply.firstTokenDelayMs);
    const content = reply.content ?? '';
    const n = Math.max(1, reply.chunks ?? 3);
    const size = Math.ceil(content.length / n) || 1;
    for (let i = 0; i < n; i++) {
      if (closed) return;
      if (reply.malformed && i === 1) res.write('this is not json\n');
      res.write(JSON.stringify({ model: body.model, message: { role: 'assistant', content: content.slice(i * size, (i + 1) * size) }, done: false }) + '\n');
      if (reply.streamError && i === 0) {
        res.end(JSON.stringify({ error: reply.streamError }) + '\n');
        return;
      }
      if (reply.dropAfterChunks !== undefined && i + 1 >= reply.dropAfterChunks) {
        res.destroy();
        return;
      }
      if (reply.delayMs) await sleep(reply.delayMs);
    }
    if (closed) return;
    res.end(
      JSON.stringify({
        model: body.model,
        message: { role: 'assistant', content: '' },
        done: true,
        done_reason: 'stop',
        prompt_eval_count: reply.promptTokens ?? 120,
        eval_count: reply.outputTokens ?? 40,
      }) + '\n',
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    get models() {
      return state.models;
    },
    set models(v: string[]) {
      state.models = v;
    },
    requests: state.requests,
    setChat(handler) {
      state.handler = handler ?? defaultChat;
    },
    queue(...replies) {
      state.queued.push(...replies);
    },
    reset() {
      state.queued.length = 0;
      state.requests.length = 0;
      state.handler = opts.chat ?? defaultChat;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
