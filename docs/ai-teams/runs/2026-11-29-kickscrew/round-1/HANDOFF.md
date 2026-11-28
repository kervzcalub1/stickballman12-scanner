# Handoff — run 2026-11-29-kickscrew, round 1

1. **Objective / scope.** Review the new KicksCrew feature only. Out of scope: everything
   else uncommitted in this worktree (PO size differences / T-1286, Undelivered re-check).
2. **Requirements and acceptance criteria.**
   Source A — the owner's request (chat, 2026-11-29): (1) pull our listed items from
   KicksCrew; (2) compare live Shopify items with KicksCrew, like "Not on SHEIN";
   (3) select items not on KicksCrew and submit them for listing; (4) check listing accuracy
   to avoid overselling. The owner tests (3) himself; one real listing was sent and accepted.
   Source B — `docs/context/kickscrew.md` (this worktree): the feature's documented behaviour.
   Criteria:
   - AC1 The read stores every live KicksCrew listing and never deletes rows on a partial read.
   - AC2 Each Shopify shoe+size gets exactly one status; matching is by style code + US size
     with the documented fallbacks (women's W, kids' letter, title model number, two codes in
     one title, name + sizes).
   - AC3 "Oversell" / "Only on KicksCrew" are raised when KicksCrew offers more than ACTIVE
     Shopify stock, and not for pairs that are on both.
   - AC4 A send creates only lines that are "Not on KicksCrew" at send time, re-planned on the
     server; price = Shopify price × pct rounded up to whole dollars; preview sends nothing.
   - AC5 Reading needs ph_team/admin; a real send needs admin or the connect_integrations
     privilege; suppliers and warehouse get 403.
   - AC6 The test suite cannot reach the live KicksCrew account; no code path can call
     `DELETE /stock/all`.
   - AC7 Project gates: `npm run build`; covering spec; new tables in `scripts/db-setup.mjs`;
     docs updated; no secret in the repository.
3. **Files in scope.** New: `api/_lib/kickscrew.js`, `api/_lib/kickscrew-sync.js`,
   `api/_lib/kickscrew-worker.js`, `api/kickscrew/listings.js`, `api/kickscrew/submit.js`,
   `src/lib/kicksCrew.js`, `src/screens/KicksCrew.jsx`, `e2e/kickscrew.spec.js`,
   `docs/context/kickscrew.md`. Edited (KicksCrew parts only): `api/_lib/db.js` (the
   "KicksCrew" section at the end of the file), `scripts/db-setup.mjs` (tables `kc_listings`,
   `kc_catalog`, `kc_submissions`), `server.mjs` (worker start), `src/api.js` (`kc*`),
   `src/App.jsx`, `src/lib/constants.js`, `src/lib/ph.js`, `src/screens/PHTeam.jsx`,
   `src/styles.css` (`.kc-*`), `playwright.config.js` (blank key), `CLAUDE.md` (one row),
   `.env.example`.
   Decisions: official Seller API (`/sapi/v2`, `x-api-key`); compare computed on read from
   three stored copies; sync state in `app_settings.kc_sync`; worker production-only.
4. **Worktree.** `/Users/kervz/sbm-t1286` · branch `feat/t1286-shipment-total` · HEAD 91889ae.
5. **Uncommitted.** Everything in item 3 (38 changed/untracked paths in the tree in total,
   including the two out-of-scope features).
6. **Fingerprint.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-1/manifest.sha256`, SHA-256 `939b82a15b63fbafb8b2f60557d9e3e2810d5417964c8964d00b1023cb68bbbf`, 1081 lines, whole worktree
   (git-ignored files excluded), made by `node /Users/kervz/sbm-codex-setup/docs/ai-teams/fingerprint.mjs`.
7. **Validation by Claude (CLAUDE_EXECUTED), logs beside this file.**
   - `npm run build` → exit 0 (`build.log`).
   - `npx playwright test e2e/kickscrew.spec.js` → 9 passed, exit 0 (`spec.log`).
   - Test port checked free first (`lsof` on the port from `e2e-port.mjs` printed nothing).
   - Earlier the same day, by hand against the live account, READ-ONLY: full listing pull
     (1,760 → 1,761 listings), catalogue lookups, and the compare against a fresh Shopify copy.
     Not logged to a file. The owner performed one real send from the page (accepted 1 of 1).
   - NOT run: the full Playwright suite; any browser check of the PH route or phone layout.
8. **Previous findings.** None (round 1).
9. **Limits.** `npm run db:setup` was run on the local database only; production has none
   of the three tables. `CREWSUPPLY_API_KEY` is not yet set on Railway. How KicksCrew's own
   Shopify app treats API-created listings is unknown.
