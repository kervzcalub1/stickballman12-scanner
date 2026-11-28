# Handoff — run 2026-11-29-kickscrew, round 5

1. **Objective / scope.** Unchanged: the READ-ONLY parts of KicksCrew; a real send must be
   unreachable (both roles confirmed that gate in round 4). Send correctness stays out of scope.
2. **Acceptance criteria.** As round 4 (AC1, AC2, AC3, AC4′, AC5, AC6, AC7). AC3 is now met
   by a design change, written up in `docs/context/kickscrew.md` ("Matched by name is NOT a
   match"): **a name can never clear an alarm.** A code-less Shopify product that looks like
   a KicksCrew listing is shown as status `name_match` — visible on the Oversell check tab,
   its pairs counted as unconfirmed — never `synced`. So the High/Low fixture from round 4
   yields an explicit, visible, unresolved line (not `only_kc`, by intent: the page also
   tells staff which Shopify product it probably is, and that the cure is a style code in
   the title).
3. **Changed since round 4.** `src/lib/kicksCrew.js` (alias groups by union-find; `name_match`
   status; catalogue across all group codes; candidates from the title, `style` only when it
   is in the title or the title has no code), `api/_lib/kickscrew.js` (row validation),
   `api/_lib/db.js` `replaceKcListings` (read_at semantics, strict <),
   `src/screens/KicksCrew.jsx` (tile + tab for name matches), `e2e/kickscrew.spec.js` (23 tests),
   `docs/context/kickscrew.md`.
4. **Worktree.** `/Users/kervz/sbm-t1286` · branch `feat/t1286-shipment-total` · HEAD 91889ae.
5. **Uncommitted.** Everything.
6. **Fingerprint.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-5/manifest.sha256`, SHA-256 `840b0baab3b3d82e8c38301357804741cae480baa0f8671819ad684f532343b9`, 1082 lines.
7. **Validation by Claude (CLAUDE_EXECUTED), logs beside this file.** `npm run build` → exit 0;
   `npx playwright test e2e/kickscrew.spec.js` → 23 passed; four neighbouring specs → 11 passed.
   The compare run on the STORED real data (no network): 1,760 listings → 1,715 synced,
   0 oversell, 3 only on KicksCrew, 27 matched by name (31 pairs, 18 shoes), 65 sendable.
   NOT run: full suite; a live sync after these changes; any send; PH route / phone layout.
8. **Findings → fixes.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md` "Round-5 fixes" (ID → fix → test) and earlier tables.
9. **For QA to weigh.**
   - R1-12 (Playwright reusing a hand-started server): existing project config, unchanged;
     cannot produce a KicksCrew write with Send refused in handler and writer. Owner item.
   - A row missed once is shown as live for one more read. Chosen on purpose.
   - Alias groups come only from codes that share a title (or a `style` that is in that
     title). An internal SKU in `style` never joins two products.
