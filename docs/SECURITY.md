# Security design and matrix

## Controls

| Control | Implementation |
|---|---|
| Password hashing | PBKDF2-HMAC-SHA256 via Web Crypto (native in `workerd`), 16-byte random salt, **100,000 iterations (provisional — see decision below)**, constant-time comparison, versioned format `pbkdf2-sha256$<iter>$<salt>$<hash>` with automatic rehash on login so the cost can be raised. Unknown users still run a dummy derivation to avoid user enumeration by timing. |
| Sessions | 256-bit random token in cookie; only its SHA-256 is stored. Idle timeout 12 h, absolute 7 days, server-side revocation (logout, logout-all, user disabled). |
| Cookies | `HttpOnly; Secure; SameSite=Strict; Path=/`; `__Host-` prefix in production. |
| CSRF | Synchronizer token per session returned by `/api/auth/session`, required in `X-CSRF-Token` for every non-GET request, plus `Origin` must match the request host. |
| Authorization | Role gate per route group (`/api/hod`, `/api/faculty`, `/api/student`) **and** resource ownership checks in `access/policy.ts` (faculty→active assignment; student→own project). Failures return 404 for resources outside scope (no existence leaks). |
| Telemetry isolation | Student endpoints use only student-safe repositories; assessment repository requires a staff capability; automated leak tests scan student responses for assessment fields. |
| Input validation | Zod on every body/query/param; length limits on all text. |
| Rate limiting | D1 fixed-window counters: login per IP and per email, mutation endpoints per user, AI endpoints per user (Phase 2). |
| Headers | CSP (`default-src 'self'`, no inline script), `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Permissions-Policy`, HSTS in production. API responses `Cache-Control: no-store`. Static headers via `public/_headers`. |
| Stored XSS | React escapes by default; Markdown from the model/students is rendered with `marked` then sanitized with DOMPurify (allow-list, no raw HTML, no `javascript:` URLs). |
| Audit | `audit_logs` for login success/failure, logout, user creation, assignments, problem publication/assignment, conversation inspection (Phase 2), assessment views. IPs stored as salted hashes. |
| Secrets | `.dev.vars` (git-ignored) locally; Cloudflare secrets in production. No secrets in `wrangler.jsonc`. |
| Demo data | Synthetic only; seeding refuses non-local targets; production requires creating the first HOD via a one-time bootstrap secret. |

## Role × resource matrix

| Resource / action | HOD | Faculty | Student |
|---|---|---|---|
| Department users list / create faculty & students | ✅ own department | ❌ | ❌ |
| Assign student to faculty | ✅ | ❌ | ❌ |
| View faculty activity | ✅ | own only | ❌ |
| Create / edit problem statements | ✅ (read all in dept) | ✅ own | ❌ |
| Assign problem to student | ✅ | ✅ only to own active students | ❌ |
| View project progress | ✅ dept | ✅ own students | ✅ own project (no telemetry) |
| Read conversations | ✅ dept (audited) | ✅ own students (audited) | ✅ own |
| Learning assessments, evidence, curves | ✅ dept | ✅ own students | ❌ **never (API-enforced)** |
| Project memory, decisions, milestones | read | read | read/write own |
| AI usage / audit logs | ✅ | ❌ | ❌ |

## Password hashing decision (open)

Measured 2026-12-06 on the development laptop:

| Runtime | PBKDF2-SHA256 100k iterations |
|---|---|
| Node Web Crypto | ~13 ms |
| Local `workerd` (wrangler dev) | ~40 ms wall time; 600k ≈ 226 ms |

Workers Free allows **10 ms CPU per request**, and OWASP currently recommends **600,000** iterations for PBKDF2-SHA256.
Local `workerd` accepts any iteration count; whether Cloudflare's production runtime caps PBKDF2 is not stated in its docs.
So password hashing inside a free Worker cannot meet both the CPU budget and current guidance. Options:

1. **Cloudflare Access in front of COBOT (recommended for production)** — Zero Trust free plan (≤50 users), identity from
   the institution's IdP or one-time PIN email; the Worker verifies the Access JWT and maps the email to a COBOT user. No
   password hashing in the Worker at all. Local development keeps the current password login.
2. **Keep PBKDF2 at 100k** — below OWASP guidance, and login may exceed the free CPU limit (Cloudflare tolerates
   occasional overruns but does not guarantee them).
3. **Raise to 600k** — meets guidance but very likely to be terminated on the free plan.

Phase 1 uses option 2 locally as a provisional setting; the hash format allows a later upgrade without resetting accounts.
