# Handoff — run 2026-11-29-kickscrew, round 6

1. **Objective / scope.** Unchanged: the READ-ONLY parts of KicksCrew; a real send must be
   unreachable (confirmed by both roles in round 4). Send correctness is out of scope.
2. **Acceptance criteria.** As round 5 (AC1, AC2, AC3, AC4′, AC5, AC6, AC7); the name-match
   design was accepted by both roles in round 5.
3. **Changed since round 5.** `src/lib/kicksCrew.js`: `kcTitleAliases` (what is a code;
   aliases only by slash or suffix), the candidate/union block, `kcSizeKey` (numeric
   normalisation). `api/_lib/db.js`: `replaceKcListings` keeps tombstones, `listKcListings`
   skips them. `api/_lib/kickscrew-sync.js`: error path keeps the newest `lastOk`.
   `e2e/kickscrew.spec.js` (26 tests). `docs/context/kickscrew.md`.
4. **Worktree.** `/Users/kervz/sbm-t1286` · branch `feat/t1286-shipment-total` · HEAD 91889ae.
5. **Uncommitted.** Everything.
6. **Fingerprint.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-6/manifest.sha256`, SHA-256 `40ad6e16b27a9a6c4d7b68812d9a78b1e2b24610bc6cce0b589bb8f4fbc21213`, 1082 lines.
7. **Validation by Claude (CLAUDE_EXECUTED), logs beside this file.** `npm run build` → exit 0;
   `npx playwright test e2e/kickscrew.spec.js` → 26 passed; four neighbouring specs → 11 passed.
   Compare on the STORED real data: 1,760 listings → 1,715 synced, 0 oversell, 3 only on
   KicksCrew, 27 matched by name, 65 sendable (unchanged from round 5 apart from 1 line
   moving between two "catalogue gap" statuses). NOT run: full suite; a live sync; any send;
   PH route / phone layout.
8. **Findings → fixes.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md` "Round-6 fixes" and the earlier tables.
9. **Accepted trade-offs (please do not re-report as blockers).**
   - R1-12: Playwright reusing a hand-started server — project config, owner item; cannot
     reach a KicksCrew write.
   - A row missed once shows as live for one more read; two overlapping misses published
     newest-first count once (V5-3).
   - Matching is conservative: a false "Only on KicksCrew" / "Matched by name" is accepted.
   - A title code needs ≥ 3 digits; a code with fewer is read only through `style` or a
     model already listed on KicksCrew.
