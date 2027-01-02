# Handoff — run 2026-11-29-setup, round 3

1. **Objective / scope.** Re-review of the setup files after round 2. Setup only; no
   application change; this does not approve the application.
2. **Acceptance criteria.** Every round-1 and round-2 finding is resolved in the files as
   they are now, and every step of the loop has a concrete invocation and output path.
3. **Changed since round 2.** `docs/ai-teams/fingerprint.sh` deleted, replaced by
   `docs/ai-teams/fingerprint.mjs`. Edited: `docs/ai-teams/QA_PROTOCOL.md` (§A, §F),
   `docs/ai-teams/INTEGRATION.md` (dispatch, job ids), `docs/ai-teams/README.md` (steps 6–7,
   release gate), `docs/ai-teams/PROJECT_CONTEXT.md` and `AGENTS.md` (test port). New run
   record `docs/ai-teams/runs/2026-11-29-setup/RUN.md` (run records are outside the fingerprint).
4. **Worktree.** `/Users/kervz/sbm-codex-setup` · branch `chore/codex-qa-setup` · HEAD 7ee918d.
5. **Uncommitted.** All setup files are uncommitted / untracked.
6. **Fingerprint.** `docs/ai-teams/runs/2026-11-29-setup/round-3/manifest.sha256`, SHA-256 `14d29ef5edaed4061b17dc6ec231364507dbd9939b964638b547917ca6503e0f`, made by
   `node docs/ai-teams/fingerprint.mjs`; 1082 lines; line format `<kind> <sha256|-> <json path>`.
7. **Validation by Claude (CLAUDE_EXECUTED).**
   - Script under the default locale and under `LC_ALL=en_US.UTF-8`: the same digest.
   - A `chmod 000` file added: `fingerprint: EACCES: permission denied, open 'zz_file'`, exit 1, no digest.
   - A file whose name contains a newline: exit 0, exactly one manifest line for it.
   - `--require-clean` on this (uncommitted) tree: `16 covered path(s) are not committed`, exit 1.
   - Round 3 itself is dispatched with `task --background --json`; job ids are in `round-3/jobs.json`.
8. **Findings → fixes.** See the table in `docs/ai-teams/runs/2026-11-29-setup/RUN.md`.
   Open going into this round: V1-2, R2-1, R2-2, R2-3, R2-4, R2-5, V2-1, V2-2, V2-3, V2-4.
9. **Limits.** Native Codex agents not verified (prompt-role mode). Read-only sandbox. The
   Stop reminder hook has not fired in a live session. `--require-clean` passing on a real
   commit is not exercised (nothing is committed; committing needs the owner's word).
