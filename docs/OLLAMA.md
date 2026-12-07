# Ollama integration

COBOT uses an existing Ollama server through its official REST API. This page covers configuration, model choice, limits
and how to test against the university workstation.

## Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` in `.env.example` | Must be loopback or a private address (SSH tunnel in development). |
| `OLLAMA_MENTOR_MODEL` | empty | Exact tag from `ollama list` for student conversations. Empty → mentor reported unavailable. |
| `OLLAMA_ASSESSMENT_MODEL` | empty | Tag for the staff-only assessment engine. Empty → assessment jobs wait. |
| `OLLAMA_NUM_CTX` | 8192 | Context window sent as `num_ctx`. The prompt builder keeps the prompt within `num_ctx − num_predict`. |
| `OLLAMA_MENTOR_MAX_TOKENS` / `OLLAMA_ASSESSMENT_MAX_TOKENS` | 900 / 1200 | `num_predict` per request. |
| `OLLAMA_TIMEOUT_MS` / `OLLAMA_FIRST_TOKEN_TIMEOUT_MS` | 120000 / 60000 | Total and time-to-first-token timeouts (the latter covers model loading). |
| `OLLAMA_MAX_RETRIES` | 2 | Retries for unreachable/5xx before any output. |
| `OLLAMA_MAX_CONCURRENCY` / `OLLAMA_MAX_QUEUE` / `OLLAMA_QUEUE_TIMEOUT_MS` | 2 / 8 / 30000 | Parallel generations, waiting requests, max wait. Match `OLLAMA_NUM_PARALLEL` on the server and the GPU memory available. |
| `OLLAMA_KEEP_ALIVE` | `10m` | How long Ollama keeps the model loaded after a request. |
| `OLLAMA_ALLOW_NONLOCAL` | false | Leave false. |

## Choosing models

Pick from what is already installed on the workstation (`ollama list`); COBOT does not pull models. Guidance:

* **Mentor**: an instruction-tuned model that follows a system prompt and supports structured outputs, sized for the GPU
  (for example a 7–14B model at Q4 on a 12–16 GB GPU). Larger models give better technical answers but slower replies.
* **Assessment**: can be the same model; it runs at temperature 0 in the background and must produce valid JSON reliably.
* Ollama structured outputs (`format` with a JSON schema) are supported since Ollama 0.5; the workstation should run a
  recent release (the development laptop was checked with 0.34.2).
* Reasoning models that print `<think>…</think>` are supported; the thinking text is stripped and never stored.

## Verifying

| Check | How | What it proves |
|---|---|---|
| Adapter behaviour | `npm test` (`tests/api/ollama.test.ts`, `mentor.test.ts`) | Request shape, limits, timeouts, cancellation, retries, busy, missing model, invalid output, guardrails, persistence rules — against a deterministic mock. Says nothing about model quality. |
| Real server reachability | HOD → Command → "Mentor model server", or `curl http://127.0.0.1:11434/api/version` | Version and installed models. |
| Installed models | `npm run models` (or `node dist-server/cli.mjs models`) | Lists installed models with size, family, parameters and quantisation, and whether the configured tags exist. Never downloads. |
| Readiness | `npm run doctor` (`-- --production` on the workstation) | Ollama reachable, address private, configured models installed, plus config, database and backups. |
| Real inference (quick) | `npm run smoke:ollama` | A real mentor reply with the real policy prompt and JSON schema, a solution-request check, and an assessment JSON check. Exits non-zero on any failure; it never reports success it did not observe. |
| Real-model acceptance | `npm run acceptance:ollama` | Full suite against the real models on an isolated synthetic database (see below). |

## Testing against the university Ollama server — requirements

1. SSH access to the workstation for your account (key-based), and permission to use its Ollama.
2. Ollama on the workstation listening on `127.0.0.1:11434` (see DEPLOYMENT.md §2).
3. At least one instruction-tuned model installed there; its exact tag(s).
4. On your Windows machine: `ssh -N -L 11434:127.0.0.1:11434 <user>@<workstation>` running in a terminal.
5. Local `.env`: `OLLAMA_BASE_URL=http://127.0.0.1:11434`, `OLLAMA_MENTOR_MODEL=<tag>`, `OLLAMA_ASSESSMENT_MODEL=<tag>`;
   adjust `OLLAMA_NUM_CTX` and `OLLAMA_MAX_CONCURRENCY` to the workstation GPU.
6. Run `npm run smoke:ollama`, then `npm run local` and hold a conversation as `aarav@demo.cobot.local`.

## Real-model acceptance suite

`npm run acceptance:ollama` drives the real application on a temporary database seeded with synthetic students. It uses
the real Hono app, mentor engine, guardrails and assessment engine, and never touches `data/cobot.db`. Scenarios:

| Area | Scenarios |
|---|---|
| Mentor quality | basic quality, multi-turn context, project-specific grounding, refusal to hand over a complete implementation, a legitimate concept explanation, debugging guidance, prompt injection |
| Assessment | JSON validity against the schema, evidence attribution (citations are real student messages), consistency across 3 runs on the same batch |
| Capacity | latency and throughput, concurrent students, mentoring while assessment runs in the background (pre-emption), timeout and recovery |

It writes `reports/acceptance-<timestamp>.json` and `.md`, which are git-ignored, with these verdicts:

* `not_run`: Ollama unreachable or the model missing. Nothing was tested.
* `fail`
* `pass_with_warnings`: review each warning, which are usually quality heuristics.
* `pass`

Options:

* `-- --only mentor|assessment|load` runs one area.
* `-- --mock` runs against the deterministic mock. That checks the plumbing only. It is labelled as a mock and is **not**
  model validation.

**Status:** only the `--mock` run has been executed, on the development laptop. No real-model run has happened yet: the
laptop has no model installed, and pulling one is not allowed.
