# Handoff — run 2026-11-29-kickscrew, round 7

1. **Objective / scope.** Unchanged: the READ-ONLY parts of KicksCrew; a real send must be
   unreachable (confirmed in rounds 4–6). Send correctness is out of scope.
2. **Acceptance criteria.** As before (AC1, AC2, AC3, AC4′, AC5, AC6, AC7).
3. **Changed since round 6.** `src/lib/kicksCrew.js`: `kcSizeKey` keeps the size letter;
   `looseSizeMatch` covers W; primary-code choice (bracket code over `style`; year suffix
   only); the lettered-size pairing is indexed by shoe. `api/_lib/db.js`
   `replaceKcListings`: `read_at` + `miss_ats` + derived `missed`. `scripts/db-setup.mjs`:
   `miss_ats`. `e2e/kickscrew.spec.js` (28 tests). `docs/context/kickscrew.md`.
4. **Worktree.** `/Users/kervz/sbm-t1286` · branch `feat/t1286-shipment-total` · HEAD 91889ae.
5. **Uncommitted.** Everything.
6. **Fingerprint.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-7/manifest.sha256`, SHA-256 `7530dec7834aea5f5a7d4108d5676cd190c85322ec413d4835440e1fae49e551`, 1082 lines.
7. **Validation by Claude (CLAUDE_EXECUTED), logs beside this file.** `npm run build` → exit 0;
   `npx playwright test e2e/kickscrew.spec.js` → 28 passed; four neighbouring specs → 11
   passed; `npm run db:setup` locally → "Tables ready". Compare on the STORED real data
   (1,760 listings, 4,490 Shopify variants, 150 ms): 1,716 synced, 0 oversell, 3 only on
   KicksCrew, 27 matched by name, 65 sendable — within 1–2 lines of round 6, so the W
   change did not disturb the ~900 women's sizes. NOT run: full suite; a live sync; any
   send; PH route / phone layout.
8. **Findings → fixes.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md` "Round-7 fixes" and earlier tables.
9. **Accepted trade-offs (not blockers).**
   - R1-12: Playwright reusing a hand-started server — project config, owner item; cannot
     reach a KicksCrew write.
   - A listing missed once shows as live for one more read.
   - Matching is conservative: a false "Only on KicksCrew" / "Matched by name" is accepted.
   - A title code needs ≥ 3 digits; a code with fewer is read only through `style` or a
     model already listed on KicksCrew.
   - V5-5: the sync STATUS LINE (display only) can show an older failure over a newer
     success in a same-instant race.
   - A slash in a title is taken as the shop's statement that two codes are one shoe. Two
     unrelated shoes written with a slash in one title would share lines (per size letter).
