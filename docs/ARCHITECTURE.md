# COBOT Mentor — Architecture

Status: Phase 2 (text mentorship) on a self-hosted stack. Supersedes the Phase 0 Cloudflare design; the transition is
recorded in [MIGRATION_SELF_HOSTED.md](MIGRATION_SELF_HOSTED.md).

## 1. Constraints

| Constraint | Consequence |
|---|---|
| Develop on Windows localhost; deploy to an Ubuntu university workstation that already runs Ollama | One cross-platform Node.js process; no cloud services, no platform-specific runtime. |
| Inference only on the university's Ollama | Server-side Ollama client; the browser never sees the model server. Ollama has no authentication, so it is reached only over loopback or a private network (SSH tunnel during development). |
| Small department scale (tens to a few hundred users) | SQLite (WAL) on local disk is sufficient and easy to back up; a single process serves API and static files. |
| GPU/CPU shared with other workstation users | Bounded model concurrency and a bounded wait queue; context and output token limits on every request. |

## 2. Topology

```
Browser (React SPA)
   │ HTTPS
   ▼
Reverse proxy on the workstation (Caddy or nginx) ── TLS, request size limit, access log, X-Real-IP
   │ http://127.0.0.1:8787  (loopback only)
   ▼
COBOT Node server (src/server/node.ts, @hono/node-server)
   ├── static web app (dist/, security headers, SPA fallback)
   └── /api  Hono app (src/server/app.ts)
          security headers · body limit · session · CSRF (PUBLIC_ORIGIN) · rate limits · audit
          ├── routes: auth, hod, faculty, student, meta
          ├── access/policy.ts        role + ownership checks (404 outside scope)
          ├── mentor/                 student-facing mentor engine (no assessment imports)
          ├── assessment/engine.ts    staff-only assessment engine (background loop)
          └── ai/ollama.ts            Ollama REST client: limits, timeouts, retries, concurrency
                 │ http://127.0.0.1:11434 (or a private address / SSH tunnel)
                 ▼
             Ollama (existing on the workstation)
   SQLite file data/cobot.db  (node:sqlite, WAL, foreign keys on)  ── backups in data/backups/
```

## 3. Repository layout

```
src/server/node.ts         HTTP server: config checks, migrations gate, static site, graceful shutdown
src/server/cli.ts          Operations CLI: migrate, verify, backup, restore, import-d1, seed, reset, create-hod
src/server/site.ts         Static files + security headers + JSON request logging
src/server/app.ts          Hono API (unchanged from Phase 1 apart from new routes)
src/server/db/             schema (Drizzle), D1-compatible SQLite adapter, migrator, maintenance, demo seed
src/server/ai/ollama.ts    Ollama client
src/server/mentor/         policy (classifier, system prompt, output checks), context builder, turn engine
src/server/assessment/     job discovery, structured assessment, durable retries
src/server/data/           directory, staff-only assessment repository, staff conversation access
src/shared/                Zod schemas and types shared by client and server
src/web/                   React SPA (Vite, Tailwind v4, R3F, Motion, Recharts, React Router, TanStack Query)
migrations/                SQL migrations (drizzle-kit), applied by the CLI with a checksum ledger
scripts/                   local, dev, reset, build-server, e2e-server, smoke-ollama
deploy/                    Docker entrypoint, Caddy/nginx configs, systemd unit, backup/restore scripts
tests/api                  Vitest: Phase 1 suite + database, Ollama adapter, mentor, guardrails, isolation
tests/support              Deterministic mock Ollama (also used by e2e)
tests/e2e                  Playwright against the bundled production server
```

## 4. Runtime behaviour

* **Startup** (`node.ts`): load `.env`; refuse to start in production without a 32+ character `SESSION_SECRET` and an `https`
  `PUBLIC_ORIGIN`; refuse to start with unapplied migrations; log the Ollama state (never the URL to clients).
* **Shutdown**: on SIGTERM/SIGINT stop accepting connections, let in-flight mentor turns finish for 15 s, then cancel them,
  close the database, force-exit at 25 s. Docker's `stop_grace_period` is 30 s.
* **Logs**: one JSON line per request (method, path, status, duration, request id) and per lifecycle event on stdout/stderr.
  No message content, passwords or tokens are logged.

## 5. Ollama client (`src/server/ai/ollama.ts`)

| Concern | Behaviour |
|---|---|
| API | Official REST API: `GET /api/version`, `GET /api/tags`, `POST /api/chat` (`stream: true`, NDJSON). |
| Configuration | `OLLAMA_BASE_URL`, `OLLAMA_MENTOR_MODEL`, `OLLAMA_ASSESSMENT_MODEL` and numeric limits (see `.env.example`), all clamped. |
| Network guard | Base URL must be loopback, RFC 1918, CGNAT, IPv6 ULA/link-local, `localhost` or `host.docker.internal`; no credentials in the URL. Override only with `OLLAMA_ALLOW_NONLOCAL=true`. |
| Discovery | `status()` combines version + installed tags → `ready`, `unconfigured`, `unreachable` or `model_missing`; cached 15 s. |
| Limits | Every request sets `num_ctx` and `num_predict`; a 24,000-character hard output cap aborts runaway generations. |
| Timeouts | Separate time-to-first-token (covers model load) and total timeouts. |
| Retries | Only transient failures (unreachable, 5xx) and only before output was received; bounded with exponential backoff. |
| Concurrency | Semaphore (`OLLAMA_MAX_CONCURRENCY`) with a bounded queue and queue timeout → `busy`. |
| Cancellation | Client disconnect aborts the request; shutdown aborts all in-flight generations. |
| Structured output | JSON schema passed as `format`; callers validate with Zod. Inline `<think>` blocks are stripped. |
| Streaming | Used internally so limits can be enforced while generating. Replies are buffered and validated before anything reaches a student, so a reply that fails validation is never partially shown. |
| Tools | Never sent. The mentor has no tools and cannot take actions. |

## 6. Mentor engine (`src/server/mentor/`)

1. **Pre-screen** (`classifyRequest`): prompt-injection attempts and questions about how the student is evaluated get a fixed,
   labelled *system notice* without calling the model. Requests for complete solutions get an extra steering instruction.
2. **Context** (`buildMentorPrompt`): policy prompt with a per-request canary token, then the problem brief, stage, project
   memory, decisions and milestones, the rolling summary, and as many recent turns as fit in
   `num_ctx − num_predict − margin`. Everything people wrote is framed as data.
3. **Generation**: mentor model, JSON schema `{reply, proposedDecisions[]}`, temperature 0.4.
4. **Validation**: Zod shape; empty reply; canary or prompt leak; code volume (≤ 15 lines per block, ≤ 30 total); internal
   evaluation terms. One retry with a specific reminder; a second failure stores a "withheld" system notice instead of the
   reply. Invalid JSON twice → HTTP 502, nothing stored.
5. **Persistence**: the student message and the reply (plus any new proposed decisions, deduplicated) are written in one
   transaction. If the model server is unavailable, busy, missing the model, times out or the client cancels, **nothing is
   stored** and the student keeps their draft. Per-conversation in-flight lock (409) and a daily per-student limit (429).
6. **Rolling summary**: when more than 30 turns are unsummarised, older turns are summarised in the background.

## 7. Assessment engine (`src/server/assessment/engine.ts`)

Logically separate from the mentor. The mentor never calls it; a background loop on the server (every 30 s):

* **discovers** conversations with at least `ASSESSMENT_TRIGGER_MESSAGES` new substantive student messages and creates an
  idempotent `assessment_jobs` row;
* **claims** one due job with a lease, sends the transcript slice to `OLLAMA_ASSESSMENT_MODEL` (temperature 0, JSON schema),
  validates it (Zod; `rubricLevel` null exactly when evidence is insufficient; "sufficient" must cite a real student message),
  and writes `learning_assessments` + `assessment_evidence` atomically;
* retries invalid output with exponential backoff up to `max_attempts` (then `dead`); model server outages **defer** the job
  without consuming attempts; skips ticks while students are waiting for the model.

Assessment tables are read only through `src/server/data/assessment.ts`, which requires a `StaffStudentAccess` capability that
only the policy layer can mint. Tests assert that student routes and the mentor never import assessment code or tables, and
that no student endpoint returns telemetry.

## 8. Phase plan

| Phase | Scope | Status |
|---|---|---|
| 1 | Auth, sessions, CSRF, RBAC, rate limiting, audit, role layouts, assignments, problem statements, design system | Done (preserved) |
| Transition | Cloudflare → Node.js + SQLite + Ollama; Argon2id; verified data import | Done |
| 2 | Text mentorship: conversations, guardrails, memory, decisions, milestones, staff transcripts, assessment engine | Done (mock-tested; real inference pending a model on the Ollama host) |
| 3 | Learning analytics views for faculty/HOD from persisted assessments | Next |
| 4 | Hardening, load drills on the workstation, deployment with approval | Later |

Voice is out of scope; the mentor takes and returns text turns, so voice can be added later as an input/output adapter.
