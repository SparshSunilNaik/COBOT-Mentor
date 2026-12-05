# Free-tier feasibility (verified 2026-12-06)

Sources: developers.cloudflare.com (workers/platform/limits, pages/functions/pricing, d1/platform/limits, d1/platform/pricing,
workers-ai/platform/pricing), console.groq.com/docs (rate-limits, models, your-data), aistudio.google.com/docs (pricing, rate-limits).

## Cloudflare

| Resource | Free limit | COBOT budget / design |
|---|---|---|
| Pages static requests | Unlimited | SPA and assets |
| Pages Functions requests | 100,000 / day (shared with Workers) | No polling; TanStack Query with long `staleTime`; a mentor turn ≈ 1 request |
| CPU | 10 ms / request | Handlers do I/O, not compute. AI time is network wait (not CPU). PBKDF2 login measured below. |
| Memory | 128 MB | Bounded context; no large in-memory joins |
| Subrequests | 50 / invocation | ≤ 2 AI calls + D1 per turn |
| D1 queries | 50 / invocation | Batched writes; typical route uses 2–6 |
| D1 reads / writes | 5M / 100k rows per day | ~40 users × 50 turns/day ≈ 2k message writes; indexed reads |
| D1 size | 500 MB per DB | Text-only; ~2 KB/message ⇒ ~200k messages before archiving |
| Workers AI | 10,000 neurons / day | Opt-in secondary provider. Paid-only catalog models are excluded. Local use requires Cloudflare login and is billed to the account, so it is off by default locally. |

## External AI

| Provider | Free limits (doc table) | Fit |
|---|---|---|
| Groq `openai/gpt-oss-120b` | 30 RPM, 1K RPD, 8K TPM, 200K TPD | Mentor turns. 8K TPM ⇒ keep a turn under ~3K tokens (summary + last 8 messages + memory). |
| Groq `openai/gpt-oss-20b` | 30 RPM, 1K RPD, 8K TPM, 200K TPD | Assessment batches (strict JSON schema). One batch per 5 substantive messages. |
| Gemini flash-lite tiers | Shown per project in AI Studio | Optional; free-tier data used to improve Google products → synthetic data only, explicit approval flag. |

Rough capacity on Groq free tier: 200K tokens/day ÷ ~3K tokens/turn ≈ 60 mentor turns/day per model. Adequate for a
pilot with synthetic data and a handful of students; **not** sufficient for a whole department. Daily application budgets
(`AI_DAILY_TOKEN_BUDGET_*`) stop before provider limits, and students see a clear "mentor capacity reached for today" state.

## PBKDF2 measurement

`npm run bench:auth` (Node): ~13 ms for 100k iterations. In local `workerd`: ~40 ms. Both exceed the 10 ms Free CPU budget,
so password login is the one free-tier hotspot. See SECURITY.md "Password hashing decision" — Cloudflare Access is the
recommended production path. Production CPU must be re-checked in Workers analytics after any deployment.

## Conclusion

Feasible at pilot scale with zero cost, provided: AI calls are budgeted, assessments are batched, and login CPU is verified
in production (fallback: Cloudflare Access). Scaling beyond the pilot needs either more free providers (with approved data
policies) or an explicitly authorised paid plan.
