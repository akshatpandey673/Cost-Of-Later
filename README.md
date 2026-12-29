# LATER — The economy of procrastination

LATER turns procrastination into a priced decision. Every task is a small economic position: what it pays, what it costs, what postponing it taxes you, and what you should do about it next. The app prices the delay, ranks what deserves your attention, drafts the first step, and captures new commitments from text, voice, or documents.

## Features

- **Economic valuation** per task: confirmed penalty/benefit, potential loss/benefit with probabilities, completion cost, delay cost, effort, reusable work, leverage, blockers, assumptions and missing information.
- **Transparent ranking** with a full score breakdown, delay simulation and manual override that never hides the computed order.
- **Task lifecycle**: complete, partially complete, abandon/write-off, reopen, block/wait, reschedule; every change is event-sourced and valuation edits create versions.
- **LATER Tax ledger and Daily Brief**: ranked priorities, highest-value work, quick wins, time-sensitive items to reconsider, ten-minute rescues, reminders, exposure and actuals.
- **Insights**: calibration of promised vs. realised outcomes, estimate accuracy, completion trends, common blockers, delayed patterns, leverage, ten-minute actions, write-off candidates, anti-drift and a reality check.
- **Add by audio**: in Add a task, attach or record audio; Sarvam AI fills every field it can hear and leaves missing fields blank.
- **Recurring commitments** with catch-up, idempotent occurrence keys, pause/resume and safe caps.
- **Reminders, deliverables, evidence, action plans and AI analysis** recorded against each task.
- **Local-first**: everything works without API keys. Sarvam features activate when `SARVAM_API_KEY` is configured, and the app always reports which services are ready.

## Tech stack

Next.js 15 (App Router, React 19, TypeScript), Tailwind CSS, Prisma + SQLite, Zod, Vitest, Sarvam AI.

## Getting started

```bash
npm install
cp .env.example .env        # optional: add SARVAM_API_KEY to enable AI features
npx prisma generate
npx prisma migrate deploy
npm run db:seed             # optional illustrative data
npm run dev                 # http://localhost:3000
```

`DATABASE_URL` defaults to `file:./dev.db` (see `.env.example`). The app creates a single local user automatically; no login is required.

## Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `DATABASE_URL` | SQLite database path | `file:./dev.db` |
| `SARVAM_API_KEY` | Sarvam AI subscription key | empty (AI disabled) |
| `SARVAM_BASE_URL` | Sarvam API base URL | `https://api.sarvam.ai` |
| `SARVAM_ENABLED` | Master kill switch for Sarvam calls | `true` |
| `SARVAM_ENABLE_*` | Per-service switches (LLM, Prism, speech, TTS, document) | `true` |

When the key is missing or a service is disabled, the relevant endpoints return a clear configuration error and deterministic local fallbacks are used where offered (for example, local brief narration and local action plans are explicitly labelled `local`, never presented as AI output).

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js development, production build and server |
| `npm run typecheck` | TypeScript, no emit |
| `npm run lint` | ESLint |
| `npm test` | Vitest suite (uses `prisma/test.db`, reset automatically) |
| `npm run prisma:generate` / `prisma:migrate` / `prisma:studio` | Prisma tooling |
| `npm run db:seed` / `db:reset` | Seed or reset the development database |

## Pages

- `/` — dashboard overview
- `/tasks`, `/tasks/[id]` — task list and full task workspace
- `/brief` — Daily Brief with optional narration
- `/insights` — calibration, trends and anti-drift insights
- `/recurrences` — recurring commitments
- `/settings` — profile, planning preferences and Sarvam status

API routes live under `src/app/api/**` and back every screen.

## Sarvam integration

| Service | Model | Used for |
| --- | --- | --- |
| Chat completions | `sarvam-105b` | Task extraction, analysis, brief narration |
| Prism (System One) | `sarvam-prism` | Structured follow-up questions |
| Speech-to-text | `saaras:v4` | Voice capture |
| Text-to-speech | `bulbul:v4-flash` | Brief narration audio |
| Document AI | Document extraction jobs | Document capture |

Requests use the `api-subscription-key` header. Retries handle 429/5xx with `Retry-After`; authentication and credit errors fail fast with actionable messages. `GET /api/sarvam/status` reports readiness per service.

## Money and dates

All money is stored and computed in integer minor units (paise) and converted only at the UI/API boundary. Currencies are formatted with `Intl.NumberFormat` using the user's region. Deadlines are stored in UTC.

## Tests

`npm test` runs 7 suites (124 tests) covering the economics engine, ranking, Sarvam client/services, task lifecycle, capture flows, recurrences, brief and insights.
