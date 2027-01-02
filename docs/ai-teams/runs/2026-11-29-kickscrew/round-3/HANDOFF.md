# Handoff — run 2026-11-29-kickscrew, round 3

1. **Objective / scope — CHANGED by the owner after round 2.** The owner chose to ship the
   READ-ONLY parts now and keep Send switched off ("go with B", 2026-11-29). In scope:
   the read (sync), the compare and its statuses, the oversell check, the page, the preview
   (plans only, sends nothing), permissions, test isolation, schema, docs.
   **Out of scope for approval: the correctness of a real send.** What IS in scope about
   Send: that it cannot happen — a real send must be unreachable while `KC_SEND` is not `on`.
   Also out of scope: the two other uncommitted features in this worktree.
2. **Acceptance criteria for this round.**
   - AC1 The read stores every live listing and can never delete on an incomplete or
     unprovable read; two reads cannot corrupt each other.
   - AC2 One status per Shopify shoe+size; matching by style code + US size with the
     documented fallbacks; results do not depend on row order.
   - AC3 An alarm ("Oversell", "Only on KicksCrew") is removed only when the two sides are
     provably the same pair; in doubt it stays.
   - AC4′ **No real send is possible:** `POST /api/kickscrew/submit {dryRun:false}` is refused
     for every role unless `KC_SEND=on`; the page offers no Send button; preview sends nothing.
     The preview's plan must still be right (it is shown to staff): only catalogue-confirmed
     sizes, sellable-stock price, no two lines to one KicksCrew size.
   - AC5 Read/preview: ph_team + admin only; warehouse and supplier 403.
   - AC6 The suite cannot reach the live account (runner + server keys blank; Send off).
   - AC7 Gates: build; covering spec; schema in `scripts/db-setup.mjs`; docs; no secret.
   Source: the owner's request and decision (chat), `docs/context/kickscrew.md`.
3. **Changed since round 2.** `api/_lib/kickscrew.js` (strict total; `kcSendEnabled`),
   `api/_lib/kickscrew-sync.js` (unique run marker; strict total), `api/_lib/db.js`
   (`replaceKcListings` optional test schema via transaction-local search_path),
   `api/kickscrew/submit.js` (Send-off gate first), `api/kickscrew/listings.js` (`sendEnabled`),
   `src/lib/kicksCrew.js` (colour rule, order-independent kids' pairing, occupied send
   targets, other-code catalogue/size, price only from priced sellable stock, plan dedupe),
   `src/screens/KicksCrew.jsx` (no Send when off; subscribes to the kc tables),
   `scripts/db-setup.mjs` (LIVE_TABLES), `playwright.config.js` (`KC_SEND` blank),
   `e2e/kickscrew.spec.js` (22 tests), `docs/context/kickscrew.md`, `.env.example`, `CLAUDE.md` (row).
   `api/_lib/kickscrew-submit.js` is UNCHANGED from round 2 (its open findings are deferred).
4. **Worktree.** `/Users/kervz/sbm-t1286` · branch `feat/t1286-shipment-total` · HEAD 91889ae.
5. **Uncommitted.** Everything.
6. **Fingerprint.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-3/manifest.sha256`, SHA-256 `e2df5e908c4bea94e0f90b175f0cb7efc090cc79ae549bf2b614fb13bd3c2031`, 1082 lines, whole worktree.
7. **Validation by Claude (CLAUDE_EXECUTED), logs beside this file.**
   - `npm run build` → exit 0 (`build.log`).
   - `npx playwright test e2e/kickscrew.spec.js` → 22 passed (`spec.log`).
   - `npx playwright test e2e/po-size-diff.spec.js e2e/undelivered-recheck.spec.js e2e/est-timezone.spec.js e2e/live-updates.spec.js` → 11 passed (`neighbours.log`).
   - `npm run db:setup` locally → "Tables ready" (live triggers created on the two kc tables).
   - NOT run: the full suite; any real send; browser check of the PH route / phone layout.
8. **Findings → fixes.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md`: the round-1 table, "After round 2", "Round-3 fixes"
   (ID → fix → test) and "Deferred with Send off" (the send-path findings, not fixed, on purpose).
9. **For QA to weigh.**
   - Deferred findings: confirm they are unreachable with Send off, rather than re-reporting them.
   - R1-12: Playwright reusing a hand-started server is existing project behaviour; with
     Send off server-side by default it can no longer lead to a write through this feature.
   - Name matching and kids' pairing are deliberately conservative: false "Only on
     KicksCrew" lines are accepted; a hidden oversell is not.
