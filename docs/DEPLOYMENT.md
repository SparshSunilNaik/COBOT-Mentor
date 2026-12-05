# Deployment (documented, not executed)

Nothing in this repository provisions Cloudflare resources or deploys. Deployment requires explicit approval after the
complete MVP is accepted locally.

## Cloudflare Pages settings

| Setting | Value |
|---|---|
| Build command | `npm run build` |
| Build output directory | `dist` |
| Functions directory | `functions/` (auto-detected) |
| Node version | 20+ |
| Config | `wrangler.jsonc` (`pages_build_output_dir: "./dist"`) |

## One-time provisioning (future, with approval)

```powershell
npx wrangler login
npx wrangler d1 create cobot-db                 # copy database_id into wrangler.jsonc (production)
npx wrangler d1 create cobot-db-preview         # preview environment database
npx wrangler d1 migrations apply cobot-db --remote
npx wrangler pages project create cobot-mentor
npx wrangler pages secret put GROQ_API_KEY
npx wrangler pages secret put SESSION_SECRET
npx wrangler pages secret put BOOTSTRAP_TOKEN    # one-time first-HOD creation, then delete
```

Workers AI on Pages: add the `ai` binding (`"ai": { "binding": "AI" }`) in `wrangler.jsonc` or the dashboard
(Cloudflare's docs currently disagree on which is required for Pages; verify at deployment time).

## Environments

`wrangler.jsonc` defines top-level (local/development), `env.preview` and `env.production`, each with its own D1 database and
variables. Preview deployments use the preview database and synthetic data only.

## Pre-production checklist

1. Privacy notice approved by the institution; students informed that mentorship interactions are subject to academic review.
2. Provider data-processing reviewed: Groq (no retention by default, ≤30-day abuse logs, US storage); Gemini free tier must
   not receive real student data; Workers AI terms reviewed.
3. `APP_ENV=production`; no demo accounts; bootstrap token rotated/removed.
4. Measure login CPU time in Workers analytics; if above the free limit, switch to Cloudflare Access (see SECURITY.md).
5. Run production smoke tests (`tests/smoke`, Phase 4) against the preview deployment first.
