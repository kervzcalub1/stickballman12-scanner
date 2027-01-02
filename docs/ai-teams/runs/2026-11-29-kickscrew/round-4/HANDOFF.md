# Handoff — run 2026-11-29-kickscrew, round 4

1. **Objective / scope.** Unchanged from round 3: the READ-ONLY parts of KicksCrew; a real
   send must be unreachable. The correctness of a real send stays out of scope (switched
   off, deferred findings listed in `RUN.md`). Other uncommitted features stay out of scope.
2. **Acceptance criteria.** As round 3 (AC1, AC2, AC3, AC4′, AC5, AC6, AC7). Two are now
   stated more precisely in `docs/context/kickscrew.md`:
   - AC1: KicksCrew's list is paged with no snapshot, so no read can be proven to be one
     consistent snapshot. The guarantee is therefore: **a stored listing is deleted only
     after two consecutive complete reads both miss it**, an older read never overwrites a
     newer one, and an unreadable row rejects the read.
   - AC4′: `KC_SEND` must be exactly `on`; the handler AND the writer both check it.
3. **Changed since round 3.** `api/_lib/kickscrew.js` (exact switch; writer guard; row
   validation; catalogue decode), `api/_lib/db.js` `replaceKcListings` (read_at freshness,
   missed counter, schema-only search_path), `scripts/db-setup.mjs` (`read_at`, `missed`),
   `api/_lib/kickscrew-sync.js` (passes readAt), `src/lib/kicksCrew.js` (number conflict,
   mutual-best over all scores, sorted candidate codes, fixed catalogue order, "every code
   answered", loose target unique among the shoe's sizes), `e2e/kickscrew.spec.js`,
   `docs/context/kickscrew.md`.
4. **Worktree.** `/Users/kervz/sbm-t1286` · branch `feat/t1286-shipment-total` · HEAD 91889ae.
5. **Uncommitted.** Everything.
6. **Fingerprint.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-4/manifest.sha256`, SHA-256 `3c566e4d201c7aa53de9b0667572a7641688645d95717f775886835dbd51479b`, 1082 lines.
7. **Validation by Claude (CLAUDE_EXECUTED), logs beside this file.** `npm run build` → exit 0;
   `npx playwright test e2e/kickscrew.spec.js` → 22 passed; four neighbouring specs → 11
   passed; `npm run db:setup` locally → "Tables ready". NOT run: full suite; a live sync
   after these changes; any send; browser check of the PH route / phone layout.
8. **Findings → fixes.** `/Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md`, section "Round-4 fixes" (ID → fix → test), plus the
   earlier tables and "Deferred with Send off".
9. **For QA to weigh.**
   - R1-12 (server reuse) is existing project configuration, not changed; with Send refused
     in both the handler and the writer it cannot produce a KicksCrew write. It is listed
     for the owner.
   - A row missed once is still shown as live for one more read (≤ 30 min in production):
     that can show a listing that is really gone for one cycle. Chosen on purpose — the
     alternative deletes live listings on a page shuffle.
   - The matching rules are deliberately conservative; a false "Only on KicksCrew" is accepted.
