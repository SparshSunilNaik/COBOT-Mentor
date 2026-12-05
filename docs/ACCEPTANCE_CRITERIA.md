# Acceptance criteria

## Phase 1 — local foundation
- [ ] `npm run local` on Windows starts the app at http://localhost:8788 using `wrangler pages dev` (workerd + local D1), with no Cloudflare login.
- [ ] Migrations apply locally; synthetic seed creates 1 department, 1 HOD, 2 faculty, 6 students, problem statements and assignments.
- [ ] Login/logout with HttpOnly, Secure, SameSite=Strict session cookie; sessions expire and can be revoked.
- [ ] Mutating requests without a valid CSRF token or with a foreign Origin are rejected (403).
- [ ] Repeated failed logins are rate limited (429).
- [ ] Each role lands on its own layout; cross-role API access returns 403.
- [ ] HOD can create faculty and student accounts and assign students to faculty.
- [ ] Faculty can create problem statements and assign them only to their own active students; assignment creates a project atomically.
- [ ] Faculty cannot read another faculty's students or projects (404).
- [ ] Student sees only their assigned problem statement and project; responses contain no assessment fields.
- [ ] Security headers present on API and static responses.
- [ ] Vitest API suite and Playwright E2E suite pass against the local Wrangler runtime.

## Phase 2 — mentor
- [ ] Groq-backed mentor answers with buffered, validated responses; failures return explicit error states (no simulated replies).
- [ ] Guardrails: refuses full implementations/solutions while remaining helpful; prompt-injection fixtures pass.
- [ ] Conversations persist and resume; project memory and decisions (propose/confirm/revise/reject) persist across sessions.
- [ ] Daily budgets and quota exhaustion produce clear UI states.

## Phase 3 — learning intelligence
- [ ] Assessment jobs triggered every N substantive messages / milestone; idempotent, retried, recoverable.
- [ ] Insufficient evidence recorded as such (no fabricated scores).
- [ ] Faculty/HOD analytics derive from persisted rows only; student endpoints never expose telemetry (tested).

## Phase 4 — readiness
- [ ] All role workflows, security boundaries, provider failures and quota drills covered by tests.
- [ ] Deployment configuration and smoke tests prepared; local approval obtained before any deployment.
