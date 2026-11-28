# AGENTS.md — shared instructions for coding agents

This file is the shared source of truth for every coding agent working in this
repository (Claude Code, OpenAI Codex, others). `CLAUDE.md` imports it and adds the
feature map; the deep detail per feature lives in `docs/context/*.md`. Read the chunk
for the feature you touch — do not read the whole codebase up front.

## Project overview

**Stickballman12 · Inventory** — a shoe-inventory system for one resale business: sign in,
scan a barcode / SKU / VIN, then receive, buy in store, shelve, rescale, price, list to
marketplaces, and mark sold / shipped. It also runs purchase orders and their
reconciliation, buying requests, and the marketplace integrations (Shopify, eBay, SHEIN,
StockX, Alias, POIZON, 17TRACK, Telegram).

| | |
|---|---|
| Language | JavaScript (ES modules). No TypeScript. |
| Front end | React 18 + Vite SPA |
| Server | Node + Express (`server.mjs`); in dev, Vite serves the app and `/api` together |
| Database | PostgreSQL through `pg` (the `sql` shim in `api/_lib/db.js`) |
| Package manager | npm (`package-lock.json`) |
| Tests | Playwright (`e2e/`), run in CI on every pull request |
| Deploy | Railway (production), from `main` |

| Path | What lives there |
|---|---|
| `src/App.jsx` | Thin shell / router only |
| `src/screens/*` | One file per page |
| `src/components/*` | Shared UI (`common.jsx` and friends) |
| `src/lib/*`, `src/hooks.js` | Pure helpers and hooks — business rules shared by browser and server live here |
| `src/api.js` | The browser's API client |
| `api/**/*.js` | HTTP handlers, routed by file path (`api/po/list.js` → `/api/po/list`) |
| `api/_lib/*` | Server libraries: `db.js` (every query), `util.js` (auth, security, rate limit), integrations, workers |
| `scripts/db-setup.mjs` | The whole schema, idempotent (`npm run db:setup`) |
| `e2e/*.spec.js` | Playwright specs, including pure-function tests |
| `docs/context/*.md` | Per-feature documentation — keep it current |

## Architecture and conventions

- **Match the surrounding code.** New page → `src/screens/`; shared UI → `src/components/`;
  rule that both sides need → `src/lib/` (pure, no I/O); query → `api/_lib/db.js`.
- **Endpoint order, every handler:** `applySecurity` → `requireAuth` / `requireRole` /
  `requirePrivilege` (admin is auto-allowed) → `rateLimit` → `getJsonBody` (256 KB cap).
  401 logs the client out; 409 means conflict.
- **Roles vs privileges.** `users.role` is the one job (warehouse · ph_team · admin ·
  supplier). `users.privileges` are permissions on top, read from the database on every
  call, never from the token. Do not add a role for something one person could hold
  alongside their job.
- **Database.** All SQL goes through the `sql` tagged template in `api/_lib/db.js`
  (parameterised). The shim **cannot nest `sql` fragments** — branch with if/else.
  Multi-statement work that must be atomic uses `sql.transaction([...])`.
- **Schema.** There are no migration files: every table and column is in
  `scripts/db-setup.mjs`, written to be re-run (`CREATE TABLE IF NOT EXISTS`,
  `ADD COLUMN IF NOT EXISTS`). Code that uses a new column before `db:setup` has run on
  that environment fails with `column "…" does not exist` — the most common outage here.
- **Time is EST (`America/New_York`) everywhere** — never the viewer's or the host's clock.
  SQL uses `AT TIME ZONE 'America/New_York'`; the UI formats through `src/lib/format.js`.
  `new Date().toISOString().slice(0,10)` and a bare `toLocale*()` are bugs here.
- **Money** is US dollars. A blank cost and a $0 cost are different things.
- **Secrets are server-side only.** `.env` is git-ignored. Gift-card codes are encrypted at
  rest and that path fails closed.
- **Live updates.** Screens re-read through `useLive`; a new table a screen reads must be
  added to `LIVE_TABLES` in `scripts/db-setup.mjs`.
- **Third-party accounts are shared by dev and production** (one Telegram bot, one
  17TRACK, eBay, SHEIN and StockX account). A local run that writes to one is a
  real write. Long-running jobs are server workers that default to production only.
- **Failed scans must say what to do next** and leave a row in `scan_failures`.
- The always-on traps (PH-excluded kinds, pre-sell, waitlist, box swap, VIN rules) are in
  `CLAUDE.md` under "Always-on gotchas" — they apply to every agent.

## Development rules

- Make the smallest change that does the job and fits the existing pattern.
- Do not add a dependency unless there is no reasonable way without it; say why.
- Do not duplicate a helper or a business rule that already exists — find it first.
- Keep existing behaviour unless the task asks for a change; never change behaviour
  outside the requested scope without saying so.
- Never weaken validation, authorisation, a security control or a data-integrity check to
  make a test pass.
- New column or table → add it to `scripts/db-setup.mjs` in the same change.
- Behaviour, setup or API changed → update the matching `docs/context/*.md` (and the row in
  `CLAUDE.md`'s context map if the summary changed).
- Never read out, print, copy or commit secret values. Checking that a variable is set is
  fine; showing it is not.

## Testing and verification

| Check | Command | Notes |
|---|---|---|
| Build | `npm run build` | Run before calling any change done |
| End-to-end + rule tests | `npm run e2e` (= `playwright test`) | Needs a local PostgreSQL in `DATABASE_URL`, migrated with `npm run db:setup` and seeded with `npm run db:seed-manheim`. Playwright starts its own server. |
| One spec | `npx playwright test e2e/<name>.spec.js` | The normal loop while working |
| CI | `.github/workflows/e2e.yml` | Every pull request and every push to `main`: `npm ci`, `db:setup`, `db:seed-manheim`, Playwright in 4 shards on an empty database |
| Lint | — | Not configured |
| Typecheck | — | Not configured (plain JavaScript) |
| Unit tests | — | No separate runner; pure functions are tested inside `e2e/*.spec.js` |

- Changed behaviour needs a targeted test; a bug fix needs a test that fails without it.
- Before changing existing behaviour, search `e2e/` for specs that assert the old one.
- The test server blanks the third-party keys listed in `playwright.config.js`. A new
  integration must be added to that list. Locally the suite REUSES a server already
  listening on the test port (with its real keys) — before a run,
  `lsof -i :"$(node docs/ai-teams/e2e-port.mjs)"` must print nothing (the helper reads
  the port the way `playwright.config.js` does, `.env` included).
- If a check could not be run, say which and why. "Tests pass" means you ran them.

## Security and reliability review

- Validate input where it enters (every handler); never trust an id, role or price from
  the browser — re-read it server-side.
- Authorise on the server. A hidden button is not a control.
- One record belonging to one supplier / buyer must not be readable or writable by another
  (check ownership, not just role).
- Use parameterised SQL only. Watch for injection, path traversal on file endpoints, SSRF
  on anything that fetches a URL, and HTML injection in anything rendered or exported.
- Think about double submits, two people acting at once, retries and half-finished jobs:
  writes that can repeat must be idempotent or guarded (`ON CONFLICT`, compare-and-set,
  "claim then act").
- A read that replaces stored data must never delete on a partial read.
- Do not log secrets, tokens, gift-card codes or personal data.
- Anything that writes to a third-party account needs a dry run / preview and a server-side
  re-check at send time.

## Independent review (Claude builds, Codex reviews)

Claude Code is the developer. OpenAI Codex is the independent QA team, in two roles
(`team_qa_reviewer`, `team_qa_validator`). The owner decides what is pushed and deployed.
The workflow is in [`docs/ai-teams/README.md`](docs/ai-teams/README.md); the handoff,
roles and verdicts in [`docs/ai-teams/QA_PROTOCOL.md`](docs/ai-teams/QA_PROTOCOL.md).
A review never replaces the tests, and a finding is closed by a verified fix.

<!-- BEGIN CLAUDE_CODEX_QA_WORKFLOW -->
## Codex QA team workflow

When invoked for this project's Claude/Codex team QA workflow, use
docs/ai-teams/PROJECT_CONTEXT.md and docs/ai-teams/QA_PROTOCOL.md.
The roles are team_qa_reviewer and team_qa_validator.
Read the current handoff and verify the exact reviewed source state.
Independently inspect evidence and return an explicit role verdict.
Keep application fixes with the Claude Development Team.
Do not change source, tests, configuration, or expected snapshots during
QA; distinguish checks you ran from evidence supplied by Claude.
Return findings to the calling coordinator for automatic correction and
re-review. Never approve missing checks or a different source snapshot.
QA approval does not authorize pushing or deployment.
<!-- END CLAUDE_CODEX_QA_WORKFLOW -->

## Definition of done

- Does what was asked, the way this repository does things.
- Tests added or updated and passing — or the gap is stated plainly.
- `npm run build` passes.
- No unrelated changes in the diff.
- `docs/context/` updated; new columns in `scripts/db-setup.mjs`.
- Both Codex QA roles have approved the current snapshot, or the human explicitly accepted
  a stated exception.
- **Nothing is committed, pushed, merged or deployed without the human's say-so.** Deploys
  go through the release runbook (`.claude/agents/devops-release.md`), which also says
  when production `db:setup` runs for a schema change.
