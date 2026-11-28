# Setup report — run 2026-11-29-setup

| Item | Result |
|---|---|
| Configuration | **CREATED** (new files) / **UPDATED** (`CLAUDE.md` additions; one word in `.claude/agents/devops-release.md`) |
| Codex integration | **VERIFIED** — plugin `codex` 1.0.6 (openai/codex-plugin-cc), Codex CLI 0.172.0; 8 real Codex tasks run through the plugin's helper across 4 rounds |
| QA mode | **SEPARATE_CODEX_ROLE_TASKS** (prompt-role mode). Native Codex agents not verified: `multi_agent_v2` is off and the plugin's task interface cannot select an agent. `.codex/agents/*.toml` hold the role definitions but nothing loads them today. |
| Completion reminder | **ENABLED in the file** — a `Stop` prompt hook (`CLAUDE_CODEX_TEAM_COMPLETION_V1`) in `.claude/settings.json`. **Not yet seen firing**: it applies to sessions started in a checkout that contains that file. |
| Source integrity | **Verified.** Fingerprint identical before and after every round; Codex reported no touched files; the only change to an existing project file other than `CLAUDE.md` is one word in the release runbook's allow-list. No application source, test, dependency, schema, env or CI file changed. |
| User action required | Start a new Claude Code session in a checkout that has these files (after they are merged, or in `/Users/kervz/sbm-codex-setup`) for the agents, commands and Stop reminder to load. Decide the open item below. |

## QA result
Round 4, fingerprint `b6eb11f10b2485d1e154ccdc2d35db59623ac763103e5bda18f22a9a21a0b2b6`:
`team_qa_reviewer` **APPROVED** (job task-mx0u2ff7-jie5s5) · `team_qa_validator` **APPROVED**
(job task-mx0u2fna-h1y2h0). 21 findings over rounds 1–3, all on the setup files; 20 fixed
and confirmed resolved by Codex.

## Open for the owner (not blocking the setup)
**R3-4.** The release runbook merges to auto-deploying `main` and then runs production
`db:setup`; `docs/context/deploy.md` says to run it before. If `db:setup` is late or fails,
new code can meet the old schema. Pre-existing; both roles classed it as the owner's
release-process decision.

## Limits
- This approves the setup files only — not the application, and nothing is authorised for release.
- Codex QA runs in a read-only sandbox: it cannot run `npm run build` or Playwright. It
  validates Claude's logs for those and runs read-only checks itself.
- `--require-clean` passing on a real commit has not been exercised (nothing is committed).
- The plugin and Codex sign-in are per person; this repository cannot install them.
