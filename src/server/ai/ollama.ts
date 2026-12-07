import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Server-side client for the official Ollama REST API (/api/version, /api/tags, /api/chat).
 *
 * Safety properties:
 *  - never called from the browser; the base URL never leaves the server;
 *  - no `tools` are ever sent (no autonomous tool use);
 *  - bounded concurrency with a bounded wait queue;
 *  - first-token and total timeouts, client cancellation, bounded retries (only before any output was received);
 *  - context window (`num_ctx`) and generation length (`num_predict`) are always set, plus a hard output-size cap;
 *  - responses are streamed internally only so limits can be enforced while generating; callers receive the complete,
 *    buffered text and validate it before anything reaches a student.
 */

export type OllamaErrorCode =
  | 'unconfigured'
  | 'unreachable'
  | 'model_missing'
  | 'timeout'
  | 'cancelled'
  | 'busy'
  | 'bad_response'
  | 'output_too_long'
  | 'upstream_error';

export class OllamaError extends Error {
  readonly code: OllamaErrorCode;
  readonly retryable: boolean;
  constructor(code: OllamaErrorCode, message: string, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

export interface OllamaConfig {
  baseUrl: string | null;
  mentorModel: string | null;
  assessmentModel: string | null;
  numCtx: number;
  mentorMaxTokens: number;
  assessmentMaxTokens: number;
  timeoutMs: number;
  firstTokenTimeoutMs: number;
  maxRetries: number;
  maxConcurrency: number;
  maxQueue: number;
  queueTimeoutMs: number;
  keepAlive: string;
  allowNonLocal: boolean;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  /** JSON schema for structured output (Ollama `format`). */
  format?: Record<string, unknown>;
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  /**
   * 'interactive' (default) for a student waiting on a reply; 'background' for assessment and summaries. Background work
   * never queues: it runs only when a slot is free and nobody is waiting, and it is pre-empted (cancelled) when a student
   * request would otherwise have to wait.
   */
  priority?: 'interactive' | 'background';
}

export interface ChatResult {
  content: string;
  model: string;
  promptTokens: number;
  outputTokens: number;
  durationMs: number;
  doneReason: string | null;
}

export type OllamaState = 'ready' | 'unconfigured' | 'unreachable' | 'model_missing';

export interface OllamaStatus {
  state: OllamaState;
  version: string | null;
  models: string[];
  mentorModel: { name: string | null; available: boolean };
  assessmentModel: { name: string | null; available: boolean };
  checkedAt: number;
}

/* ------------------------------ Network guard ------------------------------ */

/** The only host names accepted (everything else must be an IP literal, so no DNS answer can redirect requests). */
const ALLOWED_HOST_NAMES = new Set(['localhost', 'host.docker.internal']);

export function isPrivateAddress(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (ALLOWED_HOST_NAMES.has(h)) return true;
  const v = isIP(h);
  if (v === 4) {
    const [a, b] = h.split('.').map(Number) as [number, number];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (v === 6) return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80');
  return false;
}

/**
 * Ollama has no authentication, so COBOT only talks to it over loopback or a private network (including an SSH tunnel
 * to 127.0.0.1). Anything else must be explicitly allowed by the operator.
 */
export function validateOllamaUrl(raw: string, allowNonLocal: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('OLLAMA_BASE_URL is not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('OLLAMA_BASE_URL must use http or https');
  if (url.username || url.password) throw new Error('OLLAMA_BASE_URL must not contain credentials');
  if (!allowNonLocal && !isPrivateAddress(url.hostname)) {
    throw new Error(
      'OLLAMA_BASE_URL must point to loopback or a private network address (use an SSH tunnel to 127.0.0.1). ' +
        'Set OLLAMA_ALLOW_NONLOCAL=true only if the endpoint is protected another way.',
    );
  }
  return url;
}

/* ------------------------------- Concurrency ------------------------------- */

class Gate {
  private active = 0;
  private readonly waiting: { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }[] = [];
  /** Abort handles of running background generations, oldest first. */
  private readonly background: AbortController[] = [];
  constructor(
    private readonly max: number,
    private readonly maxQueue: number,
    private readonly queueTimeoutMs: number,
  ) {}

  get load() {
    return { active: this.active, waiting: this.waiting.length, background: this.background.length };
  }

  /** Background work: a free slot right now and no student waiting, otherwise `busy` immediately (never queued). */
  acquireBackground(controller: AbortController): () => void {
    if (this.active >= this.max || this.waiting.length > 0) throw new OllamaError('busy', 'Model capacity is in use by mentoring');
    this.active++;
    this.background.push(controller);
    const release = this.releaser();
    return () => {
      const i = this.background.indexOf(controller);
      if (i >= 0) this.background.splice(i, 1);
      release();
    };
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) throw new OllamaError('cancelled', 'Request was cancelled');
    if (this.active < this.max) {
      this.active++;
      return this.releaser();
    }
    if (this.waiting.length >= this.maxQueue) throw new OllamaError('busy', 'The mentor is handling too many requests right now');
    const wait = new Promise<void>((resolve, reject) => {
      const entry = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.remove(entry);
          reject(new OllamaError('busy', 'The mentor is handling too many requests right now'));
        }, this.queueTimeoutMs),
      };
      this.waiting.push(entry);
      signal?.addEventListener(
        'abort',
        () => {
          this.remove(entry);
          clearTimeout(entry.timer);
          reject(new OllamaError('cancelled', 'Request was cancelled'));
        },
        { once: true },
      );
    });
    // Mentoring has priority: cancel one background generation so this student does not wait behind it.
    this.background.shift()?.abort();
    await wait;
    this.active++;
    return this.releaser();
  }

  private remove(entry: (typeof this.waiting)[number]) {
    const i = this.waiting.indexOf(entry);
    if (i >= 0) this.waiting.splice(i, 1);
  }

  private releaser() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      const next = this.waiting.shift();
      if (next) {
        clearTimeout(next.timer);
        next.resolve();
      }
    };
  }
}

/* --------------------------------- Client ---------------------------------- */

const MAX_OUTPUT_CHARS = 24_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Some reasoning models inline their chain of thought; it is never shown or stored. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();
}

export class OllamaClient {
  readonly config: OllamaConfig;
  private readonly baseUrl: URL | null;
  private readonly configError: string | null;
  private readonly gate: Gate;
  private statusCache: { at: number; value: OllamaStatus } | null = null;
  private readonly inflight = new Set<AbortController>();

  constructor(config: OllamaConfig, private readonly fetchImpl: typeof fetch = fetch) {
    this.config = config;
    let url: URL | null = null;
    let error: string | null = null;
    if (config.baseUrl) {
      try {
        url = validateOllamaUrl(config.baseUrl, config.allowNonLocal);
      } catch (e) {
        error = (e as Error).message;
      }
    }
    this.baseUrl = url;
    this.configError = error;
    this.gate = new Gate(config.maxConcurrency, config.maxQueue, config.queueTimeoutMs);
  }

  get load() {
    return this.gate.load;
  }

  private endpoint(path: string): string {
    if (!this.baseUrl) {
      throw new OllamaError('unconfigured', this.configError ?? 'The mentor model server is not configured');
    }
    return new URL(path.replace(/^\//, ''), this.baseUrl.href.endsWith('/') ? this.baseUrl : new URL(this.baseUrl.href + '/')).href;
  }

  private async request(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new OllamaError('timeout', 'The model server did not respond in time')), init.timeoutMs ?? 5000);
    try {
      return await this.fetchImpl(this.endpoint(path), { ...init, redirect: 'error', signal: controller.signal });
    } catch (e) {
      if (e instanceof OllamaError) throw e;
      if (controller.signal.aborted) throw new OllamaError('timeout', 'The model server did not respond in time', true);
      throw new OllamaError('unreachable', 'The model server cannot be reached', true);
    } finally {
      clearTimeout(timer);
    }
  }

  private resolution: { at: number; problem: string | null } | null = null;

  /**
   * DNS guard for the two permitted host names: every address they resolve to must be loopback or private. Requests are
   * refused (`unconfigured`) otherwise. IP literals need no lookup. Re-checked at most once a minute.
   */
  async checkResolution(): Promise<string | null> {
    const host = this.baseUrl?.hostname.replace(/^\[|\]$/g, '') ?? '';
    if (!host || isIP(host) || this.config.allowNonLocal) return null;
    const now = Date.now();
    if (this.resolution && now - this.resolution.at < 60_000) return this.resolution.problem;
    let problem: string | null = null;
    try {
      const addrs = await lookup(host, { all: true });
      if (!addrs.length || addrs.some((a) => !isPrivateAddress(a.address))) problem = `${host} resolves to a non-private address`;
    } catch {
      problem = null; // Unresolvable: requests fail as unreachable, which is reported separately.
    }
    this.resolution = { at: now, problem };
    return problem;
  }

  get configurationError() {
    return this.configError ?? this.resolution?.problem ?? null;
  }

  /** Installed models with size and quantisation details (for the `models` CLI). Never downloads anything. */
  async listModelDetails(): Promise<{ name: string; sizeBytes: number | null; parameterSize: string | null; quantization: string | null; family: string | null; modifiedAt: string | null }[]> {
    const res = await this.request('/api/tags');
    if (!res.ok) throw new OllamaError('upstream_error', `Model listing failed (${res.status})`);
    type Tag = { name?: string; model?: string; size?: number; modified_at?: string; details?: { parameter_size?: string; quantization_level?: string; family?: string } };
    const body = (await res.json().catch(() => null)) as { models?: Tag[] } | null;
    return (body?.models ?? [])
      .map((m) => ({
        name: m.name ?? m.model ?? '',
        sizeBytes: typeof m.size === 'number' ? m.size : null,
        parameterSize: m.details?.parameter_size ?? null,
        quantization: m.details?.quantization_level ?? null,
        family: m.details?.family ?? null,
        modifiedAt: m.modified_at ?? null,
      }))
      .filter((m) => m.name);
  }

  /** Lists installed models. */
  async listModels(): Promise<string[]> {
    const res = await this.request('/api/tags');
    if (!res.ok) throw new OllamaError('upstream_error', `Model listing failed (${res.status})`);
    const body = (await res.json().catch(() => null)) as { models?: { name?: string; model?: string }[] } | null;
    return (body?.models ?? []).map((m) => m.name ?? m.model ?? '').filter(Boolean);
  }

  /** Reachability + model availability, cached briefly so status checks never hammer the workstation. */
  async status(force = false): Promise<OllamaStatus> {
    const now = Date.now();
    if (!force && this.statusCache && now - this.statusCache.at < 15_000) return this.statusCache.value;
    const base = {
      mentorModel: { name: this.config.mentorModel, available: false },
      assessmentModel: { name: this.config.assessmentModel, available: false },
      checkedAt: now,
    };
    let value: OllamaStatus;
    const resolutionProblem = this.baseUrl ? await this.checkResolution() : null;
    if (!this.baseUrl || resolutionProblem) {
      value = { state: 'unconfigured', version: null, models: [], ...base };
    } else {
      try {
        const versionRes = await this.request('/api/version', { timeoutMs: 3000 });
        const version = ((await versionRes.json().catch(() => ({}))) as { version?: string }).version ?? null;
        const models = await this.listModels();
        const has = (m: string | null) => Boolean(m && models.some((x) => x === m || x === `${m}:latest` || `${x}:latest` === m));
        const mentorOk = has(this.config.mentorModel);
        value = {
          state: !this.config.mentorModel || !mentorOk ? 'model_missing' : 'ready',
          version,
          models,
          mentorModel: { name: this.config.mentorModel, available: mentorOk },
          assessmentModel: { name: this.config.assessmentModel, available: has(this.config.assessmentModel) },
          checkedAt: now,
        };
      } catch {
        value = { state: 'unreachable', version: null, models: [], ...base };
      }
    }
    this.statusCache = { at: now, value };
    return value;
  }

  /** Chat completion with all limits applied. Returns only when the full response is available. */
  async chat(req: ChatRequest): Promise<ChatResult> {
    if (!this.baseUrl) throw new OllamaError('unconfigured', this.configError ?? 'The mentor model server is not configured');
    const resolutionProblem = await this.checkResolution();
    if (resolutionProblem) throw new OllamaError('unconfigured', resolutionProblem);
    let signal = req.signal;
    let release: () => void;
    if (req.priority === 'background') {
      const preempt = new AbortController();
      release = this.gate.acquireBackground(preempt);
      signal = req.signal ? AbortSignal.any([req.signal, preempt.signal]) : preempt.signal;
      req = { ...req, signal };
    } else {
      release = await this.gate.acquire(req.signal);
    }
    try {
      let attempt = 0;
      for (;;) {
        try {
          return await this.chatOnce(req);
        } catch (e) {
          const err = e instanceof OllamaError ? e : new OllamaError('upstream_error', String(e));
          if (!err.retryable || attempt >= this.config.maxRetries || req.signal?.aborted) throw err;
          attempt++;
          await sleep(Math.min(400 * 2 ** (attempt - 1), 3000));
        }
      }
    } finally {
      release();
    }
  }

  private async chatOnce(req: ChatRequest): Promise<ChatResult> {
    const controller = new AbortController();
    this.inflight.add(controller);
    const started = Date.now();
    let timeoutReason: 'first' | 'total' | null = null;
    const onAbort = () => controller.abort();
    req.signal?.addEventListener('abort', onAbort, { once: true });
    let firstTimer: NodeJS.Timeout | null = setTimeout(() => {
      timeoutReason = 'first';
      controller.abort();
    }, this.config.firstTokenTimeoutMs);
    const totalTimer = setTimeout(() => {
      timeoutReason = 'total';
      controller.abort();
    }, this.config.timeoutMs);

    const body = {
      model: req.model,
      messages: req.messages,
      stream: true,
      keep_alive: this.config.keepAlive,
      options: {
        num_ctx: this.config.numCtx,
        num_predict: req.maxTokens,
        temperature: req.temperature ?? 0.4,
      },
      ...(req.format ? { format: req.format } : {}),
    };

    let received = false;
    try {
      let res: Response;
      try {
        res = await this.fetchImpl(this.endpoint('/api/chat'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: controller.signal,
        });
      } catch {
        throw this.abortError(req.signal, timeoutReason, false) ?? new OllamaError('unreachable', 'The model server cannot be reached', true);
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let message = text;
        try {
          message = (JSON.parse(text) as { error?: string }).error ?? text;
        } catch {
          /* plain text error */
        }
        if (res.status === 404 && /model/i.test(message)) throw new OllamaError('model_missing', `Model "${req.model}" is not installed on the model server`);
        if (res.status >= 500) throw new OllamaError('upstream_error', `Model server error (${res.status})`, true);
        throw new OllamaError('upstream_error', `Model server rejected the request (${res.status}): ${message.slice(0, 200)}`);
      }
      if (!res.body) throw new OllamaError('bad_response', 'Empty response from model server');

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let promptTokens = 0;
      let outputTokens = 0;
      let doneReason: string | null = null;
      let done = false;

      while (!done) {
        let chunk: Awaited<ReturnType<typeof reader.read>>;
        try {
          chunk = await reader.read();
        } catch {
          throw this.abortError(req.signal, timeoutReason, received) ?? new OllamaError('unreachable', 'Connection to the model server was lost', !received);
        }
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line) continue;
          let event: { message?: { content?: string }; done?: boolean; done_reason?: string; prompt_eval_count?: number; eval_count?: number; error?: string };
          try {
            event = JSON.parse(line);
          } catch {
            throw new OllamaError('bad_response', 'Malformed stream from model server');
          }
          if (event.error) throw new OllamaError('upstream_error', `Model server error: ${event.error.slice(0, 200)}`);
          if (!received) {
            received = true;
            if (firstTimer) clearTimeout(firstTimer);
            firstTimer = null;
          }
          content += event.message?.content ?? '';
          if (content.length > MAX_OUTPUT_CHARS) {
            controller.abort();
            throw new OllamaError('output_too_long', 'The model produced more output than allowed');
          }
          if (event.done) {
            done = true;
            doneReason = event.done_reason ?? null;
            promptTokens = event.prompt_eval_count ?? 0;
            outputTokens = event.eval_count ?? 0;
          }
        }
      }
      if (!done) throw this.abortError(req.signal, timeoutReason, received) ?? new OllamaError('bad_response', 'The model server ended the response early');

      return { content: stripThinking(content), model: req.model, promptTokens, outputTokens, durationMs: Date.now() - started, doneReason };
    } finally {
      if (firstTimer) clearTimeout(firstTimer);
      clearTimeout(totalTimer);
      req.signal?.removeEventListener('abort', onAbort);
      this.inflight.delete(controller);
    }
  }

  private abortError(signal: AbortSignal | undefined, timeout: 'first' | 'total' | null, received: boolean): OllamaError | null {
    if (signal?.aborted) return new OllamaError('cancelled', 'Request was cancelled');
    if (timeout === 'first') return new OllamaError('timeout', 'The model did not start answering in time', false);
    if (timeout === 'total') return new OllamaError('timeout', 'The model took too long to answer', false);
    void received;
    return null;
  }

  /** Abort every in-flight generation (graceful shutdown). */
  abortAll() {
    for (const c of this.inflight) c.abort();
  }
}

export function ollamaConfigFromEnv(env: Record<string, string | undefined>): OllamaConfig {
  const int = (v: string | undefined, d: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) && v !== undefined && v !== '' ? Math.min(Math.max(Math.trunc(n), min), max) : d;
  };
  const str = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
  return {
    baseUrl: str(env.OLLAMA_BASE_URL),
    mentorModel: str(env.OLLAMA_MENTOR_MODEL),
    assessmentModel: str(env.OLLAMA_ASSESSMENT_MODEL),
    numCtx: int(env.OLLAMA_NUM_CTX, 8192, 2048, 131072),
    mentorMaxTokens: int(env.OLLAMA_MENTOR_MAX_TOKENS, 900, 64, 8192),
    assessmentMaxTokens: int(env.OLLAMA_ASSESSMENT_MAX_TOKENS, 1200, 64, 8192),
    timeoutMs: int(env.OLLAMA_TIMEOUT_MS, 120_000, 1000, 900_000),
    firstTokenTimeoutMs: int(env.OLLAMA_FIRST_TOKEN_TIMEOUT_MS, 60_000, 500, 600_000),
    maxRetries: int(env.OLLAMA_MAX_RETRIES, 2, 0, 5),
    maxConcurrency: int(env.OLLAMA_MAX_CONCURRENCY, 2, 1, 32),
    maxQueue: int(env.OLLAMA_MAX_QUEUE, 8, 0, 200),
    queueTimeoutMs: int(env.OLLAMA_QUEUE_TIMEOUT_MS, 30_000, 100, 600_000),
    keepAlive: str(env.OLLAMA_KEEP_ALIVE) ?? '10m',
    allowNonLocal: env.OLLAMA_ALLOW_NONLOCAL === 'true',
  };
}
