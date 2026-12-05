# COBOT Mentor

An AI academic project mentor for engineering departments. Faculty assign problem statements; students think their projects
through with COBOT, which guides without doing the work for them. A separate, staff-only assessment engine tracks learning
over time. Built entirely on free-tier infrastructure: Cloudflare Pages + Pages Functions + D1, with Groq as the primary
inference provider.

**Status:** Phase 1 (local foundation). Nothing is deployed. See [`docs/`](docs/) for architecture, database, security,
free-tier feasibility, design system, acceptance criteria and the (unexecuted) deployment plan.

## Run it locally (Windows)

Requirements: Node.js 20+ and npm. No Cloudflare account or login is needed.

```powershell
npm install
npm run local
```

Or double-click `start-local.cmd`. Then open **http://localhost:8788**.

`npm run local` creates `.dev.vars` (git-ignored) on first run, applies D1 migrations to a local SQLite-backed database in
`.wrangler/state`, seeds synthetic demo data, builds the app and serves it with `wrangler pages dev` — the actual Cloudflare
runtime (`workerd`), on a single origin.

### Demo accounts (local only)

All data is synthetic. Every demo account uses the password **`Cobot-Demo-2026`** (override with `DEMO_PASSWORD` before
seeding). The login page lists the accounts in development; the seed script refuses to target remote databases.

| Role | Email |
|---|---|
| Head of department | `hod@demo.cobot.local` |
| Faculty | `mehta@demo.cobot.local`, `iyer@demo.cobot.local` |
| Students | `aarav@`, `diya@`, `rohan@`, `meera@`, `kabir@`, `isha@demo.cobot.local` |

### Other commands

| Command | Purpose |
|---|---|
| `npm run dev` | Hot reload: Vite on http://localhost:5173, API in `wrangler pages dev` on :8788 |
| `npm run db:reset:local` | Wipe the local database, re-migrate and re-seed |
| `npm run db:generate` | Generate a migration after changing `src/server/db/schema.ts` |
| `npm run typecheck` | TypeScript for web, server and tooling |
| `npm test` | Vitest API suite against a real local D1 (fresh database per file) |
| `npm run test:e2e` | Playwright against `wrangler pages dev` on :8790 with an isolated database |
| `npm run bench:auth` | Measure password-hashing cost |

### AI providers (Phase 2)

Put a Groq key in `.dev.vars` (`GROQ_API_KEY=...`). Workers AI is off locally because it always calls your Cloudflare
account; Gemini's free tier uses submitted content to improve Google products, so it stays disabled unless explicitly
approved in `AI_APPROVED_PROVIDERS` and is never to receive real student data.

## Privacy

Students are told in the interface that mentorship conversations are part of their academic record and may be reviewed by
their mentor and head of department. Internal learning telemetry is never returned to students (enforced in the API and
tested). Use synthetic data until the institution approves the privacy notice and provider data processing
(see `docs/DEPLOYMENT.md`).
