# Handoff — run 2026-11-29-setup, round 1

1. **Objective / scope.** Setup smoke check only: confirm each Codex QA role can be reached
   through the installed plugin, can read this repository, and understands its own role.
   No application change is under review. This does not approve the application.
2. **Acceptance criteria** (source: the owner's setup instruction, section 10):
   a. the role identifies the project root it is working in;
   b. it has read `docs/ai-teams/QA_PROTOCOL.md` and two more project documents
      (`AGENTS.md`, `docs/ai-teams/PROJECT_CONTEXT.md`) and reports observations grounded in them;
   c. it states its own responsibilities under the protocol;
   d. it reports any defect in the setup files (`.claude/agents/team-*.md`,
      `.claude/commands/team-*.md`, `.codex/agents/*.toml`, `docs/ai-teams/*.md`, the managed
      sections in `CLAUDE.md` / `AGENTS.md`, `.claude/settings.json`).
3. **Changed files.** New: `AGENTS.md`, `docs/AI_CODE_REVIEW.md`, `docs/ai-teams/*`,
   `.claude/agents/team-dev-lead.md`, `.claude/agents/team-developer.md`,
   `.claude/commands/team-*.md`, `.claude/settings.json`, `.codex/agents/*.toml`.
   Modified: `CLAUDE.md` (additions only). No application source changed.
4. **Worktree.** `/Users/kervz/sbm-codex-setup` · branch `chore/codex-qa-setup` · HEAD 7ee918d (= origin/main).
5. **Uncommitted.** Everything in item 3 is uncommitted / untracked.
6. **Fingerprint.** `docs/ai-teams/runs/2026-11-29-setup/round-1/manifest.sha256`, SHA-256 `8cea950d9744210fce10ac9e9beb37ff6ae1026dc9652ab67d45cc68e54c7c67`,
   1081 files; excludes git-ignored files and `docs/ai-teams/runs/`.
7. **Validation by Claude.** Frontmatter of the 2 agents and 3 commands parsed; the 2 TOML
   files checked by shape only (no TOML parser on this machine); `.claude/settings.json`
   parsed as JSON; document references resolved. No build or test run: no application change.
8. **Previous findings.** None (first round).
9. **Limits.** Native Codex agents not verified (prompt-role mode). Read-only sandbox.
