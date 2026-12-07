# Acceptance criteria

Checked = verified by automated tests or a recorded manual check on the development laptop (Windows 11, Node 26.9).

## Phase 1 — foundation (preserved on the self-hosted stack)
- [x] `npm run local` on Windows starts the app at http://127.0.0.1:8787 with one command (migrate → seed on first run → build → start).
- [x] Migrations apply with a checksum ledger; the synthetic seed creates 1 department, 1 HOD, 2 faculty, 6 students, problem statements and assignments.
- [x] Login/logout with HttpOnly, Secure, SameSite=Strict session cookie; sessions expire and can be revoked.
- [x] Mutating requests without a valid CSRF token or with a foreign Origin are rejected (403).
- [x] Repeated failed logins are rate limited (429).
- [x] Each role lands on its own layout; cross-role API access returns 403.
- [x] HOD can create faculty and student accounts and assign students to faculty.
- [x] Faculty can create problem statements and assign them only to their own active students; assignment creates a project atomically.
- [x] Faculty cannot read another faculty's students or projects (404).
- [x] Student sees only their assigned problem statement and project; responses contain no assessment fields.
- [x] Security headers present on API and static responses (now served by the Node server).

## Infrastructure transition
- [x] All Cloudflare, Wrangler, Workers AI, Groq and Gemini code, configuration, dependencies and documentation removed.
- [x] Phase 1 local D1 data imported: per-table row counts identical, integrity `ok`, 0 foreign-key violations, source untouched.
- [x] Phase 1 PBKDF2 accounts log in after import and are upgraded to Argon2id.
- [x] Backups are consistent and verified; restore keeps a safety copy; retention per label.
- [x] Production refuses to start without a strong secret, an https `PUBLIC_ORIGIN`, or with pending migrations.
- [ ] Linux container build and startup verified (Docker is not installed on the development laptop).
- [ ] Graceful shutdown verified with SIGTERM on Linux (Windows has no SIGTERM delivery to Node; logic is in place).

## Phase 2 — text mentorship
- [x] Ollama adapter: discovery, missing model, unreachable, timeouts (first token and total), cancellation, bounded retries, concurrency/queue limits, output cap, malformed/aborted streams, no tools, `num_ctx`/`num_predict` always set.
- [x] Conversations start, persist and resume; messages paginate; titles from the first message.
- [x] Nothing is stored and a clear error is returned when the model server is down, the model is missing, the request times out or the output is invalid.
- [x] Guardrails: injection attempts and evaluation questions answered by labelled system notices without a model call; solution requests steered; code dumps, canary/prompt leaks and internal terms withheld after one retry.
- [x] Project memory (versioned), decisions (propose → confirm/revise/reject), stage and milestones persist; mentor-proposed decisions are deduplicated.
- [x] Students cannot access other students' conversations, decisions, milestones or memory.
- [x] Faculty/HOD read transcripts only in scope; every read is audited.
- [x] Assessment engine is separate from the mentor, uses structured output, retries with backoff, defers during outages, and never leaks to student endpoints.
- [x] Real Ollama API compatibility (version, tags, missing-model handling) checked against Ollama 0.34.2 on the laptop.
- [ ] **Real inference** against an installed model (`npm run smoke:ollama`) — pending a model on the Ollama host.

## Phase 3 — learning intelligence (mock-validated)
- [x] Versioned 8-dimension rubric (`cobot-rubric-2026.1`); every record stores student, project, dimension, rubric version, level or insufficient evidence, rationale, confidence, cited messages, model and timestamp.
- [x] Insufficient evidence is stored and shown separately from low proficiency; omitted dimensions are recorded as insufficient.
- [x] Cited messages are re-verified to exist and belong to the student and project; flagged/manipulative messages cannot be cited; injection inside transcripts does not change the output contract.
- [x] Durable queue: batch and milestone triggers, idempotent enqueue, atomic leased claim, lease-loss protection, crash recovery at start-up, exponential backoff, dead jobs visible to the HOD with audited re-queue, graceful stop.
- [x] Mentoring has priority: background requests never queue and are pre-empted when a student would wait.
- [x] Faculty guidance flags with explicit rules; per-student trajectories with an evidence drawer; HOD department distributions, monthly medians with n, faculty drill-down, project lifecycle and queue health. No composite score or ranking.
- [x] Students never see telemetry (API, data layer, import boundaries and browser checked); out-of-scope staff get 404.
- [x] Browser suite: a student conversation is assessed in the background by the worker and appears in the mentor's view.
- [ ] Assessment quality and consistency with a **real** model (`npm run acceptance:ollama` on the workstation).

## Phase 4 — security audit
- [x] Model URL: private addresses only, host-name allow-list with DNS check, redirects refused.
- [x] Production start-up refuses weak/placeholder secrets, insecure origins, dev settings, non-loopback binds and demo accounts.
- [x] Mentor Markdown links restricted to http(s)/mailto with `noopener noreferrer`.
- [x] `npm audit --omit=dev`: 0 vulnerabilities.
- [x] Legacy `.dev.vars` and `.wrangler/` removed from the development laptop with the owner's approval (never tracked in git).

## Phase 5 — deployment readiness (prepared, not run on Linux)
- [x] `npm run doctor` (`--production`) with PASS/WARN/FAIL/SKIPPED and remediation, never printing secrets (tested).
- [x] `npm run models` lists installed models and never pulls (tested).
- [x] `/api/meta/ready` returns 503 while migrations are pending (tested).
- [x] Backup → damage → restore acceptance on isolated databases: all tables identical, migration ledger intact, passwords verify, pending jobs processed afterwards, corrupt files refused (tested).
- [x] `npm run acceptance:ollama -- --mock` produces a structured report (plumbing only, labelled as mock).
- [x] Shell scripts pass `bash -n`.
- [ ] `deploy/install.sh`, systemd units, backup timer, `update.sh`/`rollback.sh` executed on Ubuntu.
- [ ] Docker Compose build and `deploy/container-smoke.sh` on Linux.
- [ ] Graceful shutdown on SIGTERM verified on Linux.
- [ ] `npm run acceptance:ollama` with the real models; load drill on the workstation.

## Phase 6 — verification on the development laptop
- [x] `npm run typecheck`, Vitest (160 tests) and Playwright (13 tests: all three roles, learning analytics, background assessment, unauthorized access) pass.
- [x] `start-local.cmd` starts the app from the repository folder and reaches readiness on 127.0.0.1:8787.
