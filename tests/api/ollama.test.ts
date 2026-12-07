import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OllamaClient, ollamaConfigFromEnv, OllamaError, stripThinking, validateOllamaUrl } from '../../src/server/ai/ollama';
import { startMockOllama, type MockOllama } from '../support/mock-ollama';

let mock: MockOllama;
beforeAll(async () => {
  mock = await startMockOllama();
});
afterAll(() => mock.close());
beforeEach(() => {
  mock.reset();
  mock.models = ['mentor-mock:latest', 'assessor-mock:latest'];
});

const client = (env: Record<string, string> = {}) =>
  new OllamaClient(
    ollamaConfigFromEnv({
      OLLAMA_BASE_URL: mock.url,
      OLLAMA_MENTOR_MODEL: 'mentor-mock',
      OLLAMA_ASSESSMENT_MODEL: 'assessor-mock',
      OLLAMA_MAX_RETRIES: '0',
      ...env,
    }),
  );
const ask = (c: OllamaClient, extra: Partial<Parameters<OllamaClient['chat']>[0]> = {}) =>
  c.chat({ model: 'mentor-mock', messages: [{ role: 'user', content: 'hello' }], maxTokens: 100, ...extra });

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(OllamaError);
    return (e as OllamaError).code;
  }
  throw new Error('expected an OllamaError');
}

describe('configuration and network guard', () => {
  it('accepts loopback, private and tunnel addresses only', () => {
    for (const ok of ['http://127.0.0.1:11434', 'http://localhost:11434', 'http://10.1.2.3:11434', 'http://192.168.1.20:11434', 'http://172.20.0.1:11434', 'http://[::1]:11434', 'http://host.docker.internal:11434']) {
      expect(() => validateOllamaUrl(ok, false)).not.toThrow();
    }
    for (const bad of ['http://8.8.8.8:11434', 'http://ollama.example.com', 'http://172.32.0.1:11434', 'ftp://127.0.0.1', 'not a url']) {
      expect(() => validateOllamaUrl(bad, false)).toThrow();
    }
    expect(() => validateOllamaUrl('http://user:pw@127.0.0.1:11434', false)).toThrow(/credentials/);
    expect(() => validateOllamaUrl('https://ollama.example.com', true)).not.toThrow();
  });

  it('clamps numeric settings and defaults sensibly', () => {
    const c = ollamaConfigFromEnv({ OLLAMA_NUM_CTX: '999999999', OLLAMA_MAX_CONCURRENCY: '0', OLLAMA_TIMEOUT_MS: 'abc' });
    expect(c.numCtx).toBe(131072);
    expect(c.maxConcurrency).toBe(1);
    expect(c.timeoutMs).toBe(120_000);
    expect(c.baseUrl).toBeNull();
  });

  it('reports unconfigured without making requests', async () => {
    const c = new OllamaClient(ollamaConfigFromEnv({}));
    expect((await c.status(true)).state).toBe('unconfigured');
    expect(await codeOf(ask(c))).toBe('unconfigured');
  });

  it('rejects a public base URL at construction and never calls it', async () => {
    const c = new OllamaClient(ollamaConfigFromEnv({ OLLAMA_BASE_URL: 'http://203.0.113.10:11434', OLLAMA_MENTOR_MODEL: 'x' }));
    expect(c.configurationError).toMatch(/loopback or a private network/);
    expect((await c.status(true)).state).toBe('unconfigured');
  });
});

describe('model discovery', () => {
  it('reports ready with version and installed models', async () => {
    const s = await client().status(true);
    expect(s.state).toBe('ready');
    expect(s.version).toBe('0.0.0-mock');
    expect(s.models).toContain('mentor-mock:latest');
    expect(s.mentorModel).toEqual({ name: 'mentor-mock', available: true });
    expect(s.assessmentModel.available).toBe(true);
  });

  it('reports a missing model', async () => {
    mock.models = ['something-else:latest'];
    const s = await client().status(true);
    expect(s.state).toBe('model_missing');
    expect(s.mentorModel.available).toBe(false);
  });

  it('reports an unreachable server', async () => {
    const s = await client({ OLLAMA_BASE_URL: 'http://127.0.0.1:9' }).status(true);
    expect(s.state).toBe('unreachable');
  });

  it('caches status briefly', async () => {
    const c = client();
    const a = await c.status(true);
    const b = await c.status();
    expect(b.checkedAt).toBe(a.checkedAt);
  });
});

describe('chat requests', () => {
  it('streams internally and returns the full buffered text with token counts', async () => {
    mock.queue({ content: 'Hello there, student.', chunks: 5, promptTokens: 77, outputTokens: 9 });
    const r = await ask(client());
    expect(r.content).toBe('Hello there, student.');
    expect(r.promptTokens).toBe(77);
    expect(r.outputTokens).toBe(9);
    expect(r.doneReason).toBe('stop');
  });

  it('always sends context/output limits and never sends tools', async () => {
    await ask(client({ OLLAMA_NUM_CTX: '4096' }), { maxTokens: 321, format: { type: 'object' } });
    const body = mock.requests.at(-1)!;
    expect(body.stream).toBe(true);
    expect(body.options).toMatchObject({ num_ctx: 4096, num_predict: 321 });
    expect(body.format).toEqual({ type: 'object' });
    expect(body.tools).toBeUndefined();
    expect(body.keep_alive).toBe('10m');
  });

  it('strips inline reasoning blocks', async () => {
    mock.queue({ content: '<think>internal chain of thought</think>Final answer.' });
    expect((await ask(client())).content).toBe('Final answer.');
    expect(stripThinking('reasoning without opener</think> answer')).toBe('answer');
  });

  it('maps a missing model to model_missing', async () => {
    expect(await codeOf(ask(client(), { model: 'not-installed' }))).toBe('model_missing');
  });

  it('maps an unreachable server to unreachable', async () => {
    expect(await codeOf(ask(client({ OLLAMA_BASE_URL: 'http://127.0.0.1:9' })))).toBe('unreachable');
  });

  it('retries transient 5xx errors a bounded number of times', async () => {
    mock.queue({ status: 500 }, { status: 503 }, { content: 'recovered' });
    const r = await ask(client({ OLLAMA_MAX_RETRIES: '2' }));
    expect(r.content).toBe('recovered');
    expect(mock.requests).toHaveLength(3);

    mock.requests.length = 0;
    mock.queue({ status: 500 }, { status: 500 }, { status: 500 }, { status: 500 });
    expect(await codeOf(ask(client({ OLLAMA_MAX_RETRIES: '1' })))).toBe('upstream_error');
    expect(mock.requests).toHaveLength(2);
  });

  it('does not retry client errors', async () => {
    mock.queue({ status: 400, error: 'bad option' }, { content: 'should not be reached' });
    expect(await codeOf(ask(client({ OLLAMA_MAX_RETRIES: '3' })))).toBe('upstream_error');
    expect(mock.requests).toHaveLength(1);
  });

  it('times out when the first token is too slow', async () => {
    mock.queue({ content: 'late', firstTokenDelayMs: 1500 });
    expect(await codeOf(ask(client({ OLLAMA_FIRST_TOKEN_TIMEOUT_MS: '500' })))).toBe('timeout');
  });

  it('times out when the whole answer is too slow', async () => {
    mock.queue({ content: 'slow stream of words', chunks: 6, delayMs: 400 });
    expect(await codeOf(ask(client({ OLLAMA_TIMEOUT_MS: '1000' })))).toBe('timeout');
  });

  it('cancels when the caller aborts', async () => {
    mock.queue({ content: 'never finished', chunks: 4, delayMs: 500 });
    const ac = new AbortController();
    const p = ask(client(), { signal: ac.signal });
    setTimeout(() => ac.abort(), 200);
    expect(await codeOf(p)).toBe('cancelled');
  });

  it('rejects malformed streams, stream errors and early disconnects', async () => {
    mock.queue({ content: 'abc def ghi', malformed: true });
    expect(await codeOf(ask(client()))).toBe('bad_response');
    mock.queue({ content: 'abc def ghi', streamError: 'out of memory' });
    expect(await codeOf(ask(client()))).toBe('upstream_error');
    mock.queue({ content: 'abc def ghi', dropAfterChunks: 1 });
    expect(['bad_response', 'unreachable']).toContain(await codeOf(ask(client())));
  });

  it('enforces a hard output cap', async () => {
    mock.queue({ content: 'x'.repeat(30_000), chunks: 10 });
    expect(await codeOf(ask(client()))).toBe('output_too_long');
  });

  it('limits concurrency and rejects when the queue is full', async () => {
    const c = client({ OLLAMA_MAX_CONCURRENCY: '1', OLLAMA_MAX_QUEUE: '0' });
    mock.queue({ content: 'first', chunks: 3, delayMs: 300 });
    const first = ask(c);
    await new Promise((r) => setTimeout(r, 50));
    expect(c.load.active).toBe(1);
    expect(await codeOf(ask(c))).toBe('busy');
    expect((await first).content).toBe('first');
    expect(c.load).toEqual({ active: 0, waiting: 0, background: 0 });
  });

  it('queues within limits and times out queued requests', async () => {
    const c = client({ OLLAMA_MAX_CONCURRENCY: '1', OLLAMA_MAX_QUEUE: '2', OLLAMA_QUEUE_TIMEOUT_MS: '200' });
    mock.queue({ content: 'slow', chunks: 3, delayMs: 300 });
    const first = ask(c);
    await new Promise((r) => setTimeout(r, 30));
    expect(await codeOf(ask(c))).toBe('busy');
    await first;
  });

  it('abortAll cancels in-flight generations (graceful shutdown)', async () => {
    const c = client();
    mock.queue({ content: 'long running answer', chunks: 5, delayMs: 400 });
    const p = ask(c);
    setTimeout(() => c.abortAll(), 150);
    expect(['unreachable', 'bad_response', 'cancelled', 'timeout']).toContain(await codeOf(p));
  });
});
