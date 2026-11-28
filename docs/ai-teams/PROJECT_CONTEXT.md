# Project context for the AI teams

Written 2026-11-29 from the repository at `origin/main` (7ee918d). Each line is marked
**[doc]** (a project document says so), **[code]** (seen in the repository) or
**[assumed]**.

## Purpose
Stickballman12 · Inventory: the working system of one shoe-resale business. Staff sign in,
scan a barcode / SKU / VIN, then receive, buy in store, shelve, rescale, price, list to
marketplaces and mark sold / shipped; it also runs purchase orders and their
reconciliation, buying requests, order cancellations, tracking, and the marketplace
integrations. **[doc: `CLAUDE.md`]**

## Architecture
- React 18 + Vite SPA; `src/App.jsx` is a thin router, one file per page in
  `src/screens/`, shared UI in `src/components/`, pure rules in `src/lib/`. **[doc + code]**
- Node + Express server `server.mjs`; handlers in `api/**/*.js` routed by file path;
  server libraries and background workers in `api/_lib/`. **[code]**
- PostgreSQL through `pg`; every query is in `api/_lib/db.js` behind a `sql` tagged
  template that cannot nest fragments. **[doc + code]**
- Schema = `scripts/db-setup.mjs`, idempotent, no migration files. **[code]**
- Plain JavaScript (ES modules), npm, `package-lock.json`. No TypeScript, no linter. **[code: `package.json`]**
- Production on Railway, deployed from `main`. **[doc: `docs/context/deploy.md`]**
- Four roles (warehouse, ph_team, admin, supplier) plus per-user privileges read from the
  database on every call. **[doc: `docs/context/auth-roles.md`]**
- All dates are EST (`America/New_York`). **[doc: `CLAUDE.md`; guarded by `e2e/est-timezone.spec.js`]**

## Document index — what governs what

| Document | Governs |
|---|---|
| `AGENTS.md` | Rules for every coding agent: conventions, checks, security review, definition of done |
| `CLAUDE.md` | The context map (one row per feature → its `docs/context/` chunk) and the always-on gotchas |
| `docs/context/architecture.md` | Stack, server, routing, component map, conventions |
| `docs/context/data-model.md` | Tables, columns, `db.js` functions, shim limits |
| `docs/context/auth-roles.md` | Sign-in, roles, privileges, sessions, throttling |
| `docs/context/deploy.md` | Railway, environment variables, `db:setup` / reset, schema-drift trap |
| `docs/context/<feature>.md` (60 files) | The requirements and behaviour of one feature each — the row in `CLAUDE.md` says which |
| `docs/*-plan.md` | Plans for multi-phase projects (SHEIN listings, store orders, eBay sync, …) |
| `docs/project-board.md` | Status of every project |
| `.claude/agents/devops-release.md` | The release runbook |
| `.github/workflows/e2e.yml` | What CI runs |
| `SOP-*.pdf` (+ `.source.html`) | Staff procedures. PDFs; not read for this setup (see limits). |

**How to find the requirements for a task:** the feature's row in `CLAUDE.md` → that
`docs/context/*.md` file → the specs in `e2e/` that already assert the behaviour.

## Commands (source in brackets; listing one is not evidence it was run)

| Purpose | Command | Source |
|---|---|---|
| Dev server (app + `/api`) | `npm run dev` → `localhost:5173` | `package.json` |
| Build | `npm run build` | `package.json` |
| Production start | `npm start` | `package.json` |
| Create / update schema | `npm run db:setup` | `package.json`, `scripts/db-setup.mjs` |
| Seed shelf locations | `npm run db:seed-manheim` | `package.json`, CI |
| All tests | `npm run e2e` (= `playwright test`) | `package.json` |
| One spec | `npx playwright test e2e/<name>.spec.js` | Playwright |
| CI | `npm ci` → Playwright install → `db:setup` → `db:seed-manheim` → `npx playwright test --shard=N/4` | `.github/workflows/e2e.yml` |
| Lint / typecheck / unit runner | none | `package.json` |
| Destructive — never as a check | `npm run db:reset`, `npm run db:go-live` | `package.json` |

## Test environment
- A local PostgreSQL in `DATABASE_URL`, migrated and seeded as above. **[code: CI]**
- Playwright starts its own server (port `E2E_PORT`, default 5189) with the third-party keys it knows about
  blanked. **That isolation has two holes on a developer machine [code:
  `playwright.config.js`, `e2e/po-dropoff.spec.js`]:**
  1. `reuseExistingServer` is on outside CI. If a server is ALREADY listening on the test
     port, the suite uses it as it is — with whatever real keys it loaded from `.env`. The
     port is `E2E_PORT` from the shell, else `E2E_PORT` in `.env`, else 5189 (the config
     loads `.env` itself). Before a local run make sure that port is free —
     `lsof -i :"$(node docs/ai-teams/e2e-port.mjs)"` must print nothing — and never
     hand-start a server there. The helper resolves the port by the config's own rule.
  2. Keys not on the blank list stay live. One spec uploads a small image to the real
     storage bucket when `R2_ACCOUNT_ID` is set (it is skipped otherwise). A new
     integration is only isolated once its key is added to the list in `playwright.config.js`.
  CI has neither problem: it has no real keys and starts its own server.
- Pure-function tests live inside `e2e/*.spec.js`; they need no browser but run under
  Playwright. **[code]**
- Dev and production share the third-party accounts. **[doc: `CLAUDE.md`, `docs/context/alerts.md`]**

## Release
`main` → Railway. Schema first: run `db:setup` against production before code that needs
it. Releases go through `.claude/agents/devops-release.md` and only on the owner's word.
**[doc: `docs/context/deploy.md`, `AGENTS.md`]**

## Conflicts and gaps
- **`README.md` is out of date.** It describes an earlier version (Google Sheets, Vercel
  functions, Neon). `CLAUDE.md` says so itself ("older notes may predate this") and wins:
  Express + PostgreSQL + Railway. **[resolved by documented precedence]**
- **Release approval.** An earlier owner instruction let finished, CI-green work ship
  without asking; the two 2026-11-29 setup instructions require explicit approval before
  any push or deploy. The later instruction is followed. **[resolved: later instruction]**
- **Order of `db:setup` in a release.** `docs/context/deploy.md` says to run production
  `db:setup` BEFORE deploying code that needs the new schema. The release runbook
  (`.claude/agents/devops-release.md` step 7) merges to the auto-deploying `main` first and
  runs `db:setup` straight after. Both predate this setup; the runbook is what releases
  actually follow, and it accepts a short window in which new code can meet the old
  schema. **Not resolved here — it is the owner's release process.** Raised to the owner
  in the setup report (finding R3-4). **[open, owner's decision]**
- No product-requirements document exists apart from `docs/context/` and the plans; a
  feature's context file is its requirement. **[observed]**
- `SOP-*.pdf` files were not read for this setup. **[limit]**
- The read-only Codex sandbox cannot run the Playwright suite (it writes files and a
  database); see `INTEGRATION.md`. **[limit]**
