import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/server/db/migrate';
import { SqlDatabase } from '../../src/server/db/sqlite';

/**
 * Starts the real server entrypoint (src/server/node.ts) as a child process, exactly as `npm run dev:api` does, on this OS
 * (Windows locally; Linux in CI or on the workstation). Covers configuration refusal, the migrations gate and a clean start.
 */

const dir = mkdtempSync(path.join(tmpdir(), 'cobot-startup-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Run {
  code: number | null;
  output: string;
  url: string | null;
  stop: () => Promise<number | null>;
}

function start(env: Record<string, string>, waitFor: RegExp, timeoutMs = 20_000): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/node.ts'], {
      env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', HOST: '127.0.0.1', PORT: '0', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let settled = false;
    const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
    const done = (url: string | null, code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        output,
        url,
        stop: async () => {
          child.kill();
          return exited;
        },
      });
    };
    const onData = (d: Buffer) => {
      output += d.toString();
      const m = /"url":"(http:\/\/127\.0\.0\.1:\d+)"/.exec(output);
      if (waitFor.test(output)) done(m?.[1] ?? null, null);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => done(null, code));
    const timer = setTimeout(() => {
      child.kill();
      if (!settled) reject(new Error(`timed out waiting for ${waitFor}: ${output}`));
    }, timeoutMs);
  });
}

describe('server startup', () => {
  it('refuses to start in production with an unsafe configuration', async () => {
    const run = await start({ APP_ENV: 'production', DATABASE_PATH: path.join(dir, 'p.db'), SESSION_SECRET: 'short' }, /never-matches/);
    expect(run.code).toBe(1);
    expect(run.output).toMatch(/SESSION_SECRET must be at least 32 characters/);
    expect(run.output).toMatch(/PUBLIC_ORIGIN must be the https/);
  });

  it('refuses to start with unapplied migrations', async () => {
    const run = await start({ APP_ENV: 'development', DATABASE_PATH: path.join(dir, 'empty.db'), SESSION_SECRET: 'Zk3v9QpL2xR7mT5wB8nY4cH6jD1fG0sA-startup' }, /never-matches/);
    expect(run.code).toBe(1);
    expect(run.output).toMatch(/unapplied migrations/);
  });

  it('starts, serves the API, reports the mentor as unavailable without Ollama, and never exposes its address', async () => {
    const file = path.join(dir, 'ok.db');
    const db = new SqlDatabase(file);
    migrate(db);
    db.close();
    const run = await start(
      {
        APP_ENV: 'development',
        DATABASE_PATH: file,
        SESSION_SECRET: 'Zk3v9QpL2xR7mT5wB8nY4cH6jD1fG0sA-startup',
        STATIC_DIR: path.join(dir, 'no-build'),
        OLLAMA_BASE_URL: 'http://127.0.0.1:9',
        OLLAMA_MENTOR_MODEL: 'm',
      },
      /"msg":"mentor model server"/,
    );
    try {
      expect(run.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const health = await fetch(`${run.url}/api/meta/health`).then((r) => r.json());
      expect(health).toMatchObject({ status: 'ok', database: 'ok', mentor: 'unavailable' });
      expect(JSON.stringify(health)).not.toContain(':9');
      expect(run.output).toMatch(/"state":"unreachable"/);
      // Without a web build the site answers 503 with a hint instead of failing.
      expect((await fetch(`${run.url}/workspace`)).status).toBe(503);
    } finally {
      await run.stop();
    }
  });

  it('rejects a public Ollama address at startup', async () => {
    const file = path.join(dir, 'pub.db');
    const db = new SqlDatabase(file);
    migrate(db);
    db.close();
    const run = await start(
      { APP_ENV: 'development', DATABASE_PATH: file, SESSION_SECRET: 'Zk3v9QpL2xR7mT5wB8nY4cH6jD1fG0sA-startup', OLLAMA_BASE_URL: 'http://203.0.113.5:11434' },
      /"msg":"mentor model server"/,
    );
    try {
      expect(run.output).toMatch(/ollama configuration rejected/);
      expect(run.output).toMatch(/"state":"unconfigured"/);
    } finally {
      await run.stop();
    }
  });
});
