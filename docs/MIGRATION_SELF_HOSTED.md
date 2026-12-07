# Migration: Cloudflare → self-hosted Node.js + SQLite + Ollama

Decision (2026-12-07): COBOT is developed on Windows localhost and self-hosted on an Ubuntu university workstation that
already runs Ollama. Cloudflare Pages/Workers/D1, Workers AI, Groq and Gemini are out of scope for this version.

## Impact assessment of the Phase 1 code (at commit `f981de3`)

| Area | Cloudflare coupling | Risk to Phase 1 | Migration |
|---|---|---|---|
| Hono app (`src/server/app.ts`, routes, middleware) | None — standard `fetch` handler | Low | Unchanged; served by `@hono/node-server`. |
| Data access (Drizzle `d1` driver + ~15 raw `DB.prepare().bind()` calls) | Typed against `D1Database` | **Medium** — every route touches it | D1-compatible adapter over `node:sqlite` (`src/server/db/sqlite.ts`) implementing `prepare/bind/first/all/raw/run/batch`. Routes, queries and policies stay byte-for-byte identical. Batch = one SQLite transaction (same atomicity as D1). |
| Schema / migrations | Applied by `wrangler d1 migrations apply` | Low | Same SQL files; applied by `cobot migrate` (own ledger table, per-file transaction, checksums). |
| Existing local data (`.wrangler/state/.../*.sqlite`) | Miniflare's SQLite file | Medium | `cobot import-d1`: read-only source, `VACUUM INTO` copy, integrity + foreign-key + per-table row-count verification, report file. Source never modified → fully reversible. |
| Pages Function entry (`functions/`) | Cloudflare-only | Low | Replaced by `src/server/node.ts` (HTTP server, static files, SPA fallback, graceful shutdown). |
| Static security headers (`public/_headers`) | Pages-only | Medium (CSP would silently disappear) | Re-implemented in the Node server; covered by tests. |
| Client IP (`cf-connecting-ip`) | Cloudflare header | Medium (rate-limit keys) | Socket address, or `X-Real-IP` only when `TRUST_PROXY=true`. |
| Origin check for CSRF | Assumed TLS terminated by Cloudflare | **Medium** — behind a reverse proxy Node sees `http://` | `PUBLIC_ORIGIN` (required in production) defines the accepted browser origin. |
| `waitUntil` background work | Workers `ExecutionContext` | Low | Already optional (`runInBackground`). |
| Password hashing (PBKDF2 100k, chosen for the 10 ms CPU cap) | Indirect | Medium | Argon2id via Node's OpenSSL (`crypto.argon2`, m=64 MiB, t=3, p=1). PBKDF2 hashes remain verifiable and are upgraded on next login. |
| AI configuration (Groq/Gemini/Workers AI vars) | Config only, no code yet | Low | Removed; Ollama-only settings. |
| Tests (Wrangler platform proxy) | Test harness only | Low | Harness uses the SQLite adapter; all Phase 1 assertions kept. |
| Frontend | None | None | Unchanged visual design; same-origin `/api`. |

## Procedure

1. Add the adapter, Node server and migrator **alongside** the Cloudflare runtime; run the full Phase 1 suite on SQLite.
2. Import the existing local D1 data and verify counts/integrity.
3. Only then delete Wrangler, `functions/`, `wrangler.jsonc`, `public/_headers` and Cloudflare documentation.

## Rollback

* Data: the D1 source file is never written. The imported database is a copy; `cobot restore <backup>` restores any backup.
* Code: Phase 1 on Cloudflare is commit `f981de3` (`git checkout f981de3`); its local data is untouched in `.wrangler/state`.
