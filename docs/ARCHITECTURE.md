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

## 7. Assessment engine (`src/server/assessment/`)

The engine is logically separate from the mentor, which never calls it. A background worker on the server runs every
`ASSESSMENT_INTERVAL_MS` (default 30 s; `ASSESSMENT_ENABLED=false` pauses it).

**Rubric** (`rubric.ts`, version `cobot-rubric-2026.1`). It has eight dimensions:

* conceptual understanding;
* problem decomposition;
* technical reasoning;
* independent thinking;
* debugging methodology;
* knowledge retention;
* adaptability;
* reflection.

Each dimension has four levels (Beginning, Developing, Proficient, Advanced) with written descriptors. Rubrics are
versioned. Every record stores its rubric version, so old records stay interpretable after the rubric changes.

**Triggers.** Discovery is pull-based and idempotent (one job per conversation and message range):

* a batch of `ASSESSMENT_TRIGGER_MESSAGES` (default 6) new substantive student messages;
* a milestone completed since the last job, once `ASSESSMENT_MILESTONE_MIN_MESSAGES` (default 2) new messages exist.

**Durable queue** (`assessment_jobs`):

* An atomic `UPDATE … RETURNING` claims a job with a lease, so two workers never take the same job.
* Results are written only while the lease is still held.
* At startup, jobs left `running` by a crash are returned to `pending` (`recoverInterruptedJobs`).
* Invalid output retries with exponential backoff (2^attempts minutes, at most 60) up to `ASSESSMENT_MAX_ATTEMPTS`, then the
  job becomes `dead`. HOD → Command → "Assessment processing" lists failed and dead jobs and can re-queue them (audited).
* Outages (no model configured, unreachable, model missing) defer a job without using an attempt. So does a busy model
  server, or a request cancelled because a student needed the model.
* Shutdown stops the timer and waits for the job in flight.

**Shared model capacity.** The engine uses the same Ollama gate as the mentor, at background priority:

* a background request never waits in the queue;
* a background request is cancelled (and deferred) when a student would otherwise have to wait.

So mentoring always comes first.

**Validation.** The transcript slice goes to the model inside a random boundary marker, with untrusted-data framing.

* Messages flagged as injection or evaluation probes are withheld.
* Manipulative messages cannot be cited.
* Mentor text is context only.

The model output (temperature 0, JSON schema) is validated with Zod:

* every cited message must be a student message of this student and project in this batch, re-checked in the database;
* `insufficient` is a separate state, never a low level;
* omitted dimensions are recorded as insufficient;
* each rationale is at most 600 characters.

**Stored per dimension:** student, project, dimension, rubric version, level or insufficient, rationale, confidence, cited
message ids, model name and timestamp (`learning_assessments` + `assessment_evidence`, one transaction).

**Staff views.** These are built only from persisted records:

* the faculty "Students who may need guidance" list. Its rules are explicit and shown in the UI: a low level in the last
  two confident records, a decline, or repeated insufficient evidence;
* per-student learning trajectories, with a drawer that shows the rationale, rubric and cited messages for each record;
* HOD department level distributions and monthly medians with sample sizes;
* the faculty drill-down, project lifecycle and queue health.

There is no composite score and no ranking of students. Synthetic demo records (model `synthetic-demo-fixture`) are labelled
in the UI.

**Isolation.** Assessment tables are read only through `src/server/data/assessment.ts`. It requires a `StaffStudentAccess`
or `StaffScope` capability, and only the policy layer can mint one (HOD: department; faculty: own students). Tests check
three things:

* student routes and the mentor never import assessment code or tables;
* no student endpoint returns telemetry;
* staff out of scope get 404.

## 8. Phase plan

| Phase | Scope | Status |
|---|---|---|
| 1 | Auth, sessions, CSRF, RBAC, rate limiting, audit, role layouts, assignments, problem statements, design system | Done (preserved) |
| Transition | Cloudflare → Node.js + SQLite + Ollama; Argon2id; verified data import | Done |
| 2 | Text mentorship: conversations, guardrails, memory, decisions, milestones, staff transcripts, assessment engine | Done (mock-tested; real inference pending a model on the Ollama host) |
| 3 | Versioned rubric, durable assessment queue, faculty/HOD learning analytics from persisted records | Done (mock-tested; real-model quality pending the acceptance suite on the workstation) |
| 4 | Security audit and hardening | Done (see SECURITY.md) |
| 5 | Deployment readiness: native systemd installer, Docker Compose, doctor, model discovery, real-model acceptance suite, backup/restore drills | Prepared; **not yet run on Linux** |
| 6 | Workstation deployment with approval; real-model acceptance; voice later | Next |

Voice is out of scope; the mentor takes and returns text turns, so voice can be added later as an input/output adapter.
