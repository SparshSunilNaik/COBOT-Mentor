# Database design (SQLite)

Source of truth: `src/server/db/schema.ts` (Drizzle). Migrations in `migrations/` are generated with `npm run db:generate`
and applied with `npm run db:migrate` (the `migrate` CLI command). The database is one SQLite file (`DATABASE_PATH`, default
`data/cobot.db`) opened with Node's built-in `node:sqlite` in WAL mode with `foreign_keys=ON` and a 5 s busy timeout. All IDs
are random UUIDs (text); all times are Unix epoch milliseconds (integer).

The application talks to SQLite through a small D1-compatible adapter (`src/server/db/sqlite.ts`: `prepare/bind/first/all/
raw/run/batch`), so the Phase 1 queries and the Drizzle `d1` driver run unchanged. `batch()` is one transaction.

## Entity overview

```
departments 1─* users (role: hod | faculty | student)
users(faculty) *─* users(student)          via faculty_student_assignments (active/revoked)
users(faculty) 1─* problem_statements
problem_statements 1─* project_assignments *─1 users(student)
project_assignments 1─1 projects
projects 1─* conversations 1─* messages
projects 1─1 project_memory ; projects 1─* decisions ; projects 1─* milestones
projects 1─* assessment_jobs 1─* learning_assessments 1─* assessment_evidence *─1 messages     (staff-only)
users 1─* sessions ; ai_usage, ai_usage_daily, audit_logs, rate_limits
```

## Tables

| Table | Purpose | Key constraints / indexes |
|---|---|---|
| `departments` | Department tenancy | `UNIQUE(code)` |
| `users` | HOD, faculty, students | `UNIQUE(email)`, `CHECK(role)`, idx `(department_id, role)` |
| `faculty_student_assignments` | Which faculty mentor which students | `UNIQUE(faculty_id, student_id)`, idx `(student_id, status)`, `(faculty_id, status)` |
| `sessions` | Server-side sessions (id = SHA-256 of cookie token) | idx `(user_id)`, `(expires_at)` |
| `problem_statements` | Faculty-authored briefs | idx `(department_id, status)`, `(created_by)` |
| `project_assignments` | Problem → student | `UNIQUE(problem_statement_id, student_id)`, idx `(student_id)` |
| `projects` | One per assignment; lifecycle stage | `UNIQUE(assignment_id)`, `CHECK(stage)`, idx `(student_id)`, `(faculty_id)` |
| `conversations` | Mentorship threads with rolling summary | idx `(project_id, updated_at)` |
| `messages` | Full history, ordered by `seq` | `UNIQUE(conversation_id, seq)`, idx `(project_id, created_at)` |
| `project_memory` | Scope, objectives, constraints, open questions (student-visible) | PK `project_id` |
| `decisions` | Proposed / confirmed / revised / rejected | idx `(project_id, status)` |
| `milestones` | Roadmap | idx `(project_id, position)` |
| `cobot_migrations` | Applied migrations with SHA-256 checksums | PK `name` |
| `assessment_jobs` | Durable assessment work queue | `UNIQUE(idempotency_key)`, idx `(status, locked_until)`, `(project_id)` |
| `learning_assessments` | Per-dimension rubric result | `UNIQUE(job_id, dimension)`, idx `(student_id, dimension, created_at)` |
| `assessment_evidence` | Message excerpts supporting an assessment | idx `(assessment_id)` |
| `ai_usage` | Per-call usage log | idx `(day, provider)`, `(user_id, day)` |
| `ai_usage_daily` | O(1) budget counters | PK `(day, provider, purpose)` |
| `audit_logs` | Security-relevant actions | idx `(created_at)`, `(actor_id, created_at)`, `(target_type, target_id)` |
| `rate_limits` | Fixed-window counters | PK `(key, window_start)` |

## Integrity rules

* **Atomicity**: multi-row writes (assign problem → assignment + project + memory + audit; a mentor turn → student message +
  reply + proposed decisions + conversation counters; an assessment → rows + evidence + job status) run in one transaction.
* **Ordering**: message `seq` is allocated inside the write transaction (`UNIQUE(conversation_id, seq)`).
* **Optimistic concurrency**: `project_memory.version` — a stale edit returns 409.
* **Isolation**: every student query filters by `student_id = session.user.id`; every faculty query joins
  `faculty_student_assignments` with `status = 'active'`; HOD queries filter by `department_id`.
* **Telemetry**: `assessment_*` tables are never joined into student-facing queries (enforced by module boundaries and tests).
* **Assessment honesty**: `learning_assessments.rubric_level` is nullable; `evidence_status = 'insufficient'` rows carry no level.
* **Pagination**: list endpoints use `limit` (≤ 50) + keyset cursors on `(created_at, id)`.
* **Retention**: expired sessions and old rate-limit windows are pruned opportunistically (bounded `DELETE … LIMIT`).

## Migrations, verification, backups

| Command | Behaviour |
|---|---|
| `migrate` | Applies each pending file in its own transaction and records its checksum. If the database already exists and migrations are pending, a verified backup (`cobot-pre-migrate-*.db`) is taken first. A changed, already-applied file is reported as a checksum mismatch (exit code 2). The server refuses to start with pending migrations. |
| `verify` | `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, per-table row counts, applied/pending migrations. |
| `backup [--label]` | SQLite online backup API (consistent while the server runs), converted to a single self-contained file, verified, retention `BACKUP_KEEP` per label. |
| `restore <file>` | Verifies the backup, backs up the current database (`pre-restore`), removes WAL files, replaces the database. Stop the server first. |
| `import-d1` | One-time import of the Phase 1 Cloudflare D1 local database (see MIGRATION_SELF_HOSTED.md). |

Migrations are forward-only. Rolling back a release that included a migration means restoring the `pre-migrate` backup taken
by that release's `migrate` step (see DEPLOYMENT.md).
