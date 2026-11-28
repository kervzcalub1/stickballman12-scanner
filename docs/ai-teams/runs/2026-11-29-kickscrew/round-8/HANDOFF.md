# Handoff — run 2026-11-29-kickscrew, round 8

1. **Objective / scope.** Unchanged: the READ-ONLY parts of KicksCrew; a real send must be
   unreachable (confirmed rounds 4–7). Send correctness is out of scope.
2. **Acceptance criteria.** As before (AC1, AC2, AC3, AC4′, AC5, AC6, AC7).
3. **Changed since round 7.** `src/lib/kicksCrew.js`: `kcScale` / `kcScaledSize`; the size
   scale applied to listings and catalogue sizes of shoes with MORE THAN ONE code; bare↔W
   stand-in only for single-code shoes; exact catalogue target must be one model;
   `kcCatalogWanted` asks about every listed model; `find` no longer adds unknown keys.
   `api/_lib/db.js` `replaceKcListings`: `kc_reads`, `missed` recounted from saved reads,
   sweep on the reads' clock. `scripts/db-setup.mjs`: `kc_reads` (and no `miss_ats`).
   `api/_lib/kickscrew-sync.js`: catalogue cap 1,500. `e2e/kickscrew.spec.js` (28 tests).
   `docs/context/kickscrew.md`.
4. **Worktree.** `/Users/kervz/sbm-t1286` · branch `feat/t1286-shipment-total` · HEAD 91889ae.
5. **Uncommitted.** Everything.
6. **Fingerprint.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-8/manifest.sha256`, SHA-256 `36ac8473b1d1c2c08dc4725eb5b34bdba90830ae9d81d63916489a4d281bca3c`, 1082 lines.
7. **Validation by Claude (CLAUDE_EXECUTED), logs beside this file.** `npm run build` → exit 0;
   `npx playwright test e2e/kickscrew.spec.js` → 28 passed; four neighbouring specs → 11
   passed; `npm run db:setup` locally → "Tables ready".
   One live READ-ONLY sync after the changes (not logged to a file): 1,755 listings read and
   proven complete, 601 catalogue lookups (genders: 641 mens, 257 womens, 43 kids, 2 baby,
   1 unisex). Compare on that data: 1,702 synced, 0 oversell, 3 only on KicksCrew, 27
   matched by name, 23 fewer-on-KicksCrew, 70 sendable.
   **Measured on that data:** applying the gender scale to every shoe gave 13 "Only on
   KicksCrew" (10 of them pairs that are on both); restricted to two-code shoes: 3.
   NOT run: full suite; any send; PH route / phone layout.
8. **Findings → fixes.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md` "Round-8 fixes" and earlier tables.
9. **Accepted trade-offs (not blockers).**
   - R1-12: Playwright reusing a hand-started server — project config, owner item.
   - A listing missed once shows as live for one more read.
   - Matching is conservative: a false "Only on KicksCrew" / "Matched by name" is accepted.
   - A title code needs ≥ 3 digits.
   - V5-5: the sync status LINE can show an older failure over a newer success (display only).
   - A slash in a title is the shop's statement that two codes are one shoe.
   - **Single-code shoes ignore KicksCrew's gender label** (item 7 explains why, with the
     measurement). The consequence: on a single-code shoe a Shopify `9W` pairs with a
     KicksCrew `9` when it is the only candidate on both sides, whatever the label.
   - A two-code shoe whose models have no catalogue answer yet is matched on exact keys only.
