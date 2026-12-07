# Security design and matrix

## Controls

| Control | Implementation |
|---|---|
| Password hashing | **Argon2id** via Node's built-in `crypto.argon2` (OpenSSL 3.5), m = 64 MiB, t = 3, p = 1, 16-byte salt, PHC string format. Meets the OWASP baseline (≥ 19 MiB, t ≥ 2); ~25 ms per hash on the development laptop. Phase 1 `pbkdf2-sha256$…` hashes still verify (constant-time) and are re-hashed with Argon2id on the next successful login. Malformed or weakened parameters are rejected. Unknown users run a dummy hash to avoid timing-based user enumeration. |
| Sessions | 256-bit random token in a cookie; only its SHA-256 is stored. Idle timeout 12 h, absolute 7 days, server-side revocation (logout, logout-all, user disabled). |
| Cookies | `HttpOnly; Secure; SameSite=Strict; Path=/`; `__Host-` prefix in production. |
| CSRF | Synchronizer token per session (`X-CSRF-Token` on every non-GET request) **and** an `Origin` check. In production the only accepted origin is `PUBLIC_ORIGIN` (the https URL users open), so it works behind a TLS-terminating proxy without trusting forwarded headers. |
| Authorization | Role gate per route group and resource ownership checks in `access/policy.ts`. Out-of-scope resources return 404. Mentor, conversation, decision and milestone endpoints check that the project belongs to the student. |
| Telemetry isolation | Student routes and the mentor engine never import assessment code or tables (tested); the assessment repository requires a staff capability; `studentJson()` rejects telemetry field names at runtime; leak tests scan every student endpoint after real assessment rows exist. |
| Input validation | Zod on every body and query; length limits on all text (mentor messages ≤ 4,000 characters, request bodies ≤ 64 KB). |
| Rate limiting | SQLite fixed-window counters: login per IP and per email, mutations per user; daily mentor-turn limit per student; bounded model concurrency/queue. |
| Client IP | Socket address; `X-Real-IP` only when `TRUST_PROXY=true` (set by the proxy on the same host, which overwrites any client value). Stored only as salted hashes. |
| Headers | API: CSP `default-src 'none'`, `no-store`. Web app (served by the Node server): CSP `default-src 'self'` with no inline script, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Permissions-Policy`, HSTS in production. |
| Stored XSS | React escapes by default; mentor Markdown is rendered with `marked` and sanitised with DOMPurify (no raw HTML, images, forms, styles or `javascript:` URLs). |
| Audit | `audit_logs` for login success/failure, logout, user creation, assignments, problem publication/assignment, **conversation inspection** (every staff transcript read), student and assessment views. |
| Secrets | `.env` (git-ignored, created locally with a random `SESSION_SECRET`); `.env.example` holds no secrets. No default production credentials: the first HOD is created with `create-hod` and a password supplied at that moment. |
| Demo data | Synthetic only; seeding and reset are refused when `APP_ENV=production`; the demo-account listing endpoint is development-only; a production server refuses to start if any `@demo.cobot.local` account exists in its database. Synthetic assessment records carry the model name `synthetic-demo-fixture` and are labelled in the UI. |

## Model server (Ollama) controls

| Risk | Control |
|---|---|
| Ollama has no authentication | Bind Ollama to `127.0.0.1` on the workstation and block 11434 in the firewall (see DEPLOYMENT.md). COBOT refuses non-private `OLLAMA_BASE_URL` values unless explicitly overridden (and the override is refused in production). During development use an SSH tunnel. |
| SSRF via the model URL | The URL is fixed by the operator, not by users. Only `http(s)`, no credentials or path. Host names other than `localhost` and `host.docker.internal` are rejected; anything else must be an IP literal in a loopback or private range (IPv4, IPv6 ULA and link-local, and IPv4-mapped IPv6). Every request uses `redirect: 'error'`, so a redirect cannot move it to another host. Allowed host names are re-resolved (cached for 60 s), and the client refuses to call out if any resolved address is public. |
| Exposure to the browser | The browser only talks to COBOT. Students see `available/busy/offline`; the HOD sees state, version and model names. No endpoint returns the model server address. |
| Prompt injection | Deterministic pre-screen (no model call for injection attempts); untrusted-data framing in the prompt; canary token; output checks; no tools. |
| Solution dumping | Steering instruction for solution requests; code-volume limits enforced on output; violating replies are withheld, not shown. |
| Fabricated answers | When the model is unavailable/invalid, the API returns an error and stores nothing; the UI says COBOT is offline. Notices from guardrails are labelled system messages. |
| Resource exhaustion | `num_ctx`, `num_predict`, output cap, timeouts, concurrency and queue limits; daily per-student limit; assessment work yields to waiting students. |

## Role × resource matrix

| Resource / action | HOD | Faculty | Student |
|---|---|---|---|
| Department users list / create faculty & students | ✅ own department | ❌ | ❌ |
| Assign student to faculty | ✅ | ❌ | ❌ |
| View faculty activity | ✅ | own only | ❌ |
| Create / edit problem statements | ✅ (read all in dept) | ✅ own | ❌ |
| Assign problem to student | ✅ | ✅ only to own active students | ❌ |
| View project progress | ✅ dept | ✅ own students | ✅ own project (no telemetry) |
| Read conversations | ✅ dept (every read audited) | ✅ own students (every read audited) | ✅ own |
| Learning assessments, evidence, curves, guidance flags | ✅ dept | ✅ own students | ❌ **never (API-enforced)** |
| Department learning analytics, faculty drill-down | ✅ | ❌ | ❌ |
| Assessment job queue (view failed, re-queue) | ✅ (audited) | ❌ | ❌ |
| Project memory, decisions, milestones, stage | read | read | read/write own |
| Mentor model server status | ✅ (no address) | ❌ | availability only |
| AI usage / audit logs | ✅ | ❌ | ❌ |

## Password hashing decision (resolved)

The Phase 1 constraint (10 ms CPU per request on Workers Free) no longer applies on a self-hosted server. Argon2id with the
parameters above replaces PBKDF2; existing PBKDF2 hashes are upgraded transparently at next login (tested end to end on
imported Phase 1 data). The parameters are versioned in the hash, so they can be raised later without resetting accounts.

## Production start-up checks

With `APP_ENV=production` the server logs each problem and refuses to start if any of these hold:

* `SESSION_SECRET` is shorter than 32 characters, has fewer than 12 distinct characters, or looks like a placeholder
  (`change-me`, `example`, `secret`, `password`, `placeholder`);
* `PUBLIC_ORIGIN` is missing, not https, or has a path;
* `ALLOWED_DEV_ORIGINS`, `DEMO_PASSWORD` or `OLLAMA_ALLOW_NONLOCAL=true` is set;
* `HOST` is not loopback (unless `ALLOW_NON_LOOPBACK_BIND=true`);
* `TRUST_PROXY=true` is set without a loopback bind;
* migrations are pending;
* demo accounts are present.

`node dist-server/cli.mjs doctor --production` reports the same checks, plus file modes, disk and backups. Values are never
printed.

## Phase 4 security audit (December 2026)

| Area | Finding | Action |
|---|---|---|
| Model URL / SSRF | Redirects were not explicitly refused, and a host name's resolved addresses were not checked. | Host name allow-list, DNS resolution check, `redirect: 'error'` (tested). |
| Production config | A placeholder-looking secret, `DEMO_PASSWORD` or `OLLAMA_ALLOW_NONLOCAL` was accepted in production. | Refused at start-up (tested). |
| Demo vs production data | Nothing stopped a seeded development database from being deployed. | Production refuses databases with demo accounts; the doctor flags them. |
| Mentor Markdown links | Links allowed any scheme DOMPurify permits and opened in the same tab. | Only `https:`, `http:` and `mailto:`; `target=_blank` with `rel="noopener noreferrer nofollow"`. |
| Error responses | A `debug` field is added to 500 responses in development only. | Confirmed it is absent in production. |
| Telemetry isolation | Re-audited after adding guidance, analytics and the job queue. | Import-boundary tests, out-of-scope 404 tests, and student-endpoint leak scans with real assessment rows. Student UI checked in the browser suite. |
| Assessment manipulation | Students could try to steer their own assessment through message content. | Random transcript boundary, untrusted-data framing, flagged messages withheld, manipulation phrases not citable, citations re-verified in the DB. |
| Dependencies | `npm audit --omit=dev`: 0 vulnerabilities. Dev only: `drizzle-kit` pulls `@esbuild-kit` (4 moderate, dev server only, never shipped). | Monitor; not in the production bundle. |
| Legacy files | `.dev.vars` (git-ignored, Phase 1 Cloudflare secrets file) is no longer read by any code. It is referenced only by `.gitignore` and `.dockerignore`. The git-ignored `.wrangler/` directory (~66 MB of Phase 1 local state and logs) is also unused, except as an optional source for `db:import-d1`. | **Recommendation:** once the Phase 1 import is no longer needed, delete both (`Remove-Item .dev.vars; Remove-Item -Recurse .wrangler`). Rotate any real secret that `.dev.vars` ever held. Not deleted without the owner's approval. Contents were not displayed. |
