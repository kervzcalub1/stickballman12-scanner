# Handoff — run 2026-11-29-kickscrew, round 2

1. **Objective / scope.** Re-review of the KicksCrew feature after the round-1 fixes. Same
   scope as round 1; the two other uncommitted features in this worktree stay out of scope.
2. **Requirements and acceptance criteria.** As round 1 (AC1–AC7), with these now written
   down in `docs/context/kickscrew.md` (rewritten sections: Matching, Statuses, The read,
   Submit, Tests). One criterion is sharpened by the fixes: AC4 — a send re-reads the
   involved Shopify products and KicksCrew models live and fails closed.
3. **Changed since round 1.**
   - `src/lib/kicksCrew.js` — rewritten compare (per-size code resolution, size rules,
     catalogue-confirmed eligibility, price of sellable stock, stricter name matching,
     `can_send` / `send_size`).
   - `api/_lib/kickscrew.js` — complete-read proof in `kcListAllListings`; `kcModelListings`;
     the write is never retried.
   - `api/_lib/kickscrew-sync.js` — completeness re-check, injectable replace, honest `catalogLeft`.
   - `api/_lib/db.js` (KicksCrew section) — `replaceKcListings` in one transaction under an
     advisory lock; `startKcSubmission` / `finishKcSubmission`; `claimKcSend` / `releaseKcSend`.
   - `api/_lib/kickscrew-submit.js` (new) and `api/kickscrew/submit.js` (now thin).
   - `scripts/db-setup.mjs` — `kc_submissions.by_id` TEXT (+ ALTER for an existing table).
   - `src/screens/KicksCrew.jsx` — preview invalidation, uncertain/failed reporting, only `can_send` rows tickable.
   - `playwright.config.js` — key blanked in the runner process too.
   - `e2e/kickscrew.spec.js` — rewritten, 21 tests. `docs/context/kickscrew.md` — rewritten sections.
4. **Worktree.** `/Users/kervz/sbm-t1286` · branch `feat/t1286-shipment-total` · HEAD 91889ae.
5. **Uncommitted.** Everything (as round 1).
6. **Fingerprint.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-2/manifest.sha256`, SHA-256 `9313ab22fa3060c86d28ad953f37b27bd05d5618351a36389eb3111e18a50b5e`, 1082 lines, whole worktree.
7. **Validation by Claude (CLAUDE_EXECUTED), logs beside this file.**
   - `npm run build` → exit 0 (`build.log`).
   - `npx playwright test e2e/kickscrew.spec.js` → 21 passed, exit 0 (`spec.log`).
   - `npx playwright test e2e/po-size-diff.spec.js e2e/undelivered-recheck.spec.js e2e/est-timezone.spec.js` → 9 passed (`neighbours.log`).
   - `npm run db:setup` on the local database → "Tables ready" (the by_id ALTER applied).
   - One live READ-ONLY sync from a script after the fixes: 1,760 listings read (total matched),
     1 stale row removed, 16 catalogue lookups; compare: 1,742 synced, 0 oversell, 3 only on
     KicksCrew, 65 sendable, 27 lines matched by name. Not logged to a file.
   - NOT run: the full Playwright suite; a real send through the new path (no send was made
     after the fixes); browser check of the PH route / phone layout.
8. **Round-1 findings → fixes.** The table in `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md` maps every ID (R1-1…R1-15,
   V1-1…V1-11) to the files changed and the test that pins it.
9. **Limits / decisions for QA to weigh.**
   - R1-12 / V1-10: the runner key is blanked and the HTTP test asserts the server is
     unconfigured before any send. Playwright reusing a hand-started server is existing
     project behaviour shared by every integration; it is not changed here.
   - R1-14 has no dedicated test.
   - The send claim lives in `app_settings` with a 3-minute expiry, not a database lock.
   - Name matching is now deliberately conservative: on real data it leaves 3 "Only on
     KicksCrew" lines where 1 or 2 may be true pairs. That is the intended trade.
