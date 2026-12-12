# Handoff — run 2026-11-29-setup, round 4

1. **Objective / scope.** Re-review of the setup files after round 3. Setup only.
2. **Acceptance criteria.** The findings open going into this round are resolved in the
   files as they are now; the loop is runnable as documented.
3. **Changed since round 3.** `docs/ai-teams/fingerprint.mjs` (git stderr = failure; a
   deleted tracked file has no line), new `docs/ai-teams/e2e-port.mjs`,
   `docs/ai-teams/QA_PROTOCOL.md` §A, `docs/ai-teams/README.md` (release gate wording),
   `docs/ai-teams/PROJECT_CONTEXT.md` (port preflight; a new entry under "Conflicts and
   gaps"), `AGENTS.md` (port preflight; definition of done), `.claude/agents/devops-release.md`
   (root-Markdown allow-list now includes AGENTS.md — the only change to that file).
4. **Worktree.** `/Users/kervz/sbm-codex-setup` · branch `chore/codex-qa-setup` · HEAD 7ee918d.
5. **Uncommitted.** All setup files are uncommitted / untracked.
6. **Fingerprint.** `docs/ai-teams/runs/2026-11-29-setup/round-4/manifest.sha256`, SHA-256 `b6eb11f10b2485d1e154ccdc2d35db59623ac763103e5bda18f22a9a21a0b2b6`, by `node docs/ai-teams/fingerprint.mjs`; 1083 lines.
7. **Validation by Claude (CLAUDE_EXECUTED).**
   - A folder with a file inside, `chmod 000`: `fingerprint: git ls-files reported a problem: warning: could not open directory 'zz_dir/': Permission denied`, exit 1, no digest.
   - Tracked file `call-summary.txt` deleted (unstaged): digest `9389ce98…cf6dafa`; the same deletion staged (`git rm --cached`): `9389ce98…cf6dafa` — identical. File and index then restored; fingerprint back to the pre-test value.
   - `e2e-port.mjs`: `E2E_PORT=6199` in the shell → 6199; only in `./.env` → 6199; neither → 5189.
8. **Findings → fixes.** Table in `docs/ai-teams/runs/2026-11-29-setup/RUN.md`. Open going
   in: R3-1, R3-2, R3-3, R3-4, V3-1, V3-2, V3-3, V2-4.
   **R3-4 is deliberately not fixed:** it is about the order of steps in the project's
   existing release runbook (merge to auto-deploying main, then production db:setup), which
   predates this setup and is the owner's process. The setup no longer asserts the opposite
   order (AGENTS.md now defers to the runbook), the conflict with `docs/context/deploy.md` is
   recorded in PROJECT_CONTEXT.md, and it is being raised to the owner for a decision.
9. **Limits.** Prompt-role mode. Read-only sandbox. Stop reminder not fired live.
   `--require-clean` passing on a real commit is not exercised (nothing is committed).
