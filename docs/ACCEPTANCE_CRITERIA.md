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

## Phase 3 — learning intelligence
- [ ] Faculty/HOD learning analytics views derived only from persisted assessments.

## Phase 4 — readiness
- [ ] Load drill on the workstation with the chosen models; deployment with approval.
