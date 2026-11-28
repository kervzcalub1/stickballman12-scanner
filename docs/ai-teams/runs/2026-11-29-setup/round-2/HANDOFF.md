# Handoff — run 2026-11-29-setup, round 2

1. **Objective / scope.** Re-review of the setup files after round 1. Setup only; no
   application change; this does not approve the application.
2. **Acceptance criteria** (owner's setup instruction §10, items 5–6): each round-1 finding
   is resolved in the setup files, and every step of the future loop has a concrete
   invocation and output path (dispatch, wait, collect, fix, new handoff, re-review,
   summary, release gate) in `docs/ai-teams/README.md`, `INTEGRATION.md`, `QA_PROTOCOL.md`.
3. **Changed since round 1.** New `docs/ai-teams/fingerprint.sh`. Edited
   `docs/ai-teams/QA_PROTOCOL.md` (§A fingerprint), `docs/ai-teams/INTEGRATION.md` (job
   lookup table), `docs/ai-teams/PROJECT_CONTEXT.md` (test environment), `AGENTS.md`
   (testing bullet), `.claude/commands/team-dev.md`, `team-qa.md`, `team-status.md`.
4. **Worktree.** `/Users/kervz/sbm-codex-setup` · branch `chore/codex-qa-setup` · HEAD 7ee918d.
5. **Uncommitted.** All setup files are uncommitted / untracked.
6. **Fingerprint.** `docs/ai-teams/runs/2026-11-29-setup/round-2/manifest.sha256`, SHA-256 `1a0cb8f29b5489eefbdb71196d5a0e93d7f2bfbbfec6bfe19c814643ef4ee27a`, made by
   `docs/ai-teams/fingerprint.sh`; 1082 lines; excludes git-ignored files and `docs/ai-teams/runs/`.
7. **Validation by Claude (CLAUDE_EXECUTED).**
   - Same tree, script run under `LC_ALL=C` default and under `LC_ALL=en_US.UTF-8`: both printed
     `1a0cb8f2…ee27a` (before the handoff was written).
   - Unreadable file test (a `chmod 000` file added, then removed): `exit=1  stdout=[]  stderr=[docs/ai-teams/fingerprint.sh: line 17: zz_unreadable.tmp: Permission denied ]`
   - Manifest has 2 lines with the executable bit, including `.claude/hooks/deploy-route.sh`.
   - `status`, `result`, `cancel` accept `--cwd` in helper 1.0.6 (`valueOptions: ["cwd", …]`).
8. **Round-1 findings → fixes.**
   - **R1-1 / V1-1** (locale-dependent sort) → `fingerprint.sh` uses `LC_ALL=C sort -zu`; QA_PROTOCOL §A now calls the script.
   - **R1-2** (mode not covered) → each manifest line starts with `x` / `-` (executable bit), `l` for a symlink.
   - **V1-2** (digest from a partial manifest) → `set -euo pipefail`; a file that cannot be read stops the script before any digest is printed; a deleted tracked file is listed as `D`.
   - **V1-3** (job lookup without --cwd) → INTEGRATION.md table passes `--cwd "<worktree>"` on status / wait / result / cancel and says why.
   - **R1-3 / V1-4** (isolation overstated) → PROJECT_CONTEXT.md "Test environment" and the AGENTS.md testing bullet now state both holes: a server already on port 5189 is reused with its real keys; keys not on the blank list stay live (the R2 upload spec).
   - **R1-4** (bare INTEGRATION.md path) → the three commands use full `docs/ai-teams/…` paths.
9. **Limits.** Native Codex agents not verified (prompt-role mode). Read-only sandbox. The
   Stop reminder hook has not fired in a live session yet (it applies to sessions started
   in a checkout that contains `.claude/settings.json`).
