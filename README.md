# COBOT Mentor

An academic project mentor for engineering departments. Faculty assign problem statements; students think their projects
through with COBOT, which guides without doing the work for them. A separate, staff-only assessment engine records learning
evidence over time.

Runs as a single Node.js server with a SQLite database, and uses a **self-hosted Ollama** server for inference. Develop on
Windows (localhost); deploy later to an Ubuntu workstation that already runs Ollama. There are no cloud dependencies.

**Status:** Text mentorship (Phase 2), learning intelligence (Phase 3), the security audit (Phase 4) and deployment tooling
(Phase 5) are implemented. They are tested on Windows against a deterministic mock model server. Nothing is deployed:

* the Linux install, systemd and Docker paths are prepared but not yet run on Linux;
* no real-model run has happened yet.

To deploy on the workstation, follow [`docs/WORKSTATION_QUICKSTART.md`](docs/WORKSTATION_QUICKSTART.md). See [`docs/`](docs/) for architecture, security, database, Ollama, deployment and acceptance criteria.

## Run it locally (Windows, macOS or Linux)

Requirements: **Node.js 24.7 or newer** (uses the built-in `node:sqlite` and `crypto.argon2`; tested on 26.9) and npm.

Run every npm command **from the repository folder**, the one that contains `package.json`. Running it from the parent
folder (for example `D:\ment`) fails with `npm error ENOENT … package.json`.

```powershell
cd D:\ment\COBOT-Mentor
npm install
npm run local
```

Or double-click `start-local.cmd`, which always runs from its own folder. Then open **http://127.0.0.1:8787**.

`npm run local` creates `.env` from `.env.example` on first run (with a random `SESSION_SECRET`), applies migrations to
`data/cobot.db` (taking a verified backup first if the database exists), seeds synthetic demo data on first run, builds the
web app and server bundle and starts the same server that production runs.

### Talking to COBOT locally

Mentoring needs an Ollama server. Without one, everything else works and the workspace shows COBOT as offline.

1. Install and start Ollama on this machine (it listens on `127.0.0.1:11434` by default), **or** open an SSH tunnel to the
   workstation's Ollama: `ssh -N -L 11434:127.0.0.1:11434 <user>@<workstation>` (keeps the URL on loopback).
2. In `.env`, set `OLLAMA_MENTOR_MODEL` (and `OLLAMA_ASSESSMENT_MODEL`) to tags shown by `ollama list`.
3. Check real inference: `npm run smoke:ollama`.

### Demo accounts (local only)

All data is synthetic. Every demo account uses the password **`Cobot-Demo-2026`** (override with `DEMO_PASSWORD` before
seeding). The login page lists the accounts in development; seeding is refused when `APP_ENV=production`.

| Role | Email |
|---|---|
| Head of department | `hod@demo.cobot.local` |
| Faculty | `mehta@demo.cobot.local`, `iyer@demo.cobot.local` |
| Students | `aarav@`, `diya@`, `rohan@`, `meera@`, `kabir@`, `isha@demo.cobot.local` |

### Commands

| Command | Purpose |
|---|---|
| `npm run local` | One-command local run on http://127.0.0.1:8787 |
| `npm run dev` | Hot reload: Vite on http://localhost:5173, API (tsx watch) on :8787 |
| `npm run build` / `npm start` | Typecheck + build web and server bundle / start the built server |
| `npm run db:migrate` | Apply migrations (backs up first when migrations are pending) |
| `npm run db:verify` | Integrity check, foreign keys, row counts, migration status |
| `npm run db:backup` / `npm run db:restore -- <file>` | Verified online backup / restore (stop the server first) |
| `npm run db:import-d1` | Import the Phase 1 Cloudflare D1 local database (read-only source, verified copy) |
| `npm run db:reset` | Back up, wipe and re-seed the **local** database (refused in production) |
| `npm run create-hod -- --email … --name … --department-code … --department-name …` | First real account (password via `COBOT_INITIAL_PASSWORD` or stdin) |
| `npm run typecheck` | TypeScript for web, server and tooling |
| `npm test` | Vitest API suite (fresh SQLite database per file; mock Ollama) |
| `npm run test:e2e` | Playwright against the bundled server on :8790 with an isolated database and mock Ollama |
| `npm run smoke:ollama` | Real-inference smoke test against `OLLAMA_BASE_URL` (no mocks) |
| `npm run doctor` (`-- --production`) | Deployment readiness checks with remediation; never prints secrets |
| `npm run models` | Models installed on the Ollama server and whether the configured tags exist (never downloads) |
| `npm run acceptance:ollama` | Real-model acceptance suite on an isolated synthetic database → `reports/` (`-- --mock` checks plumbing only) |
| `npm run test:all` | Typecheck, Vitest and Playwright |

## Privacy

Students are told in the interface that mentorship conversations are part of their academic record and may be reviewed by
their mentor and head of department; staff transcript reads are audited. Internal learning telemetry is never returned to
students (enforced in the API and the data layer, and tested). Inference stays on the university's own Ollama server, reached
only over loopback or a private network. Use synthetic data until the institution approves the privacy notice.
