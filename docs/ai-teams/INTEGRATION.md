# How Codex is called

Verified 2026-11-29 on this machine. Re-verify after a plugin or Codex update.

## What is installed
- **Plugin:** `codex` from `openai/codex-plugin-cc`, version **1.0.6** (Claude Code plugin,
  installed per user under `~/.claude/plugins/`, not in this repository).
- **Codex CLI:** `codex-cli 0.172.0`. Sign-in: ChatGPT login, checked with `/codex:setup`.
  Model and effort: Codex's own defaults — never set here.
- **Stop-time review gate** (the plugin's own): off. Not used by this workflow.

## The route this workflow uses
The plugin's documented helper, run with Bash from the coordinator:

```bash
CODEX_HELPER="$(ls -d ~/.claude/plugins/cache/openai-codex/codex/*/ | sort -V | tail -1)scripts/codex-companion.mjs"
WT="<absolute worktree path>"; ROUND="$WT/docs/ai-teams/runs/<run-id>/round-<n>"

# 1. dispatch — one background job per role; the answer carries the job id
node "$CODEX_HELPER" task --background --cwd "$WT" --prompt-file "$ROUND/prompt-reviewer.md"  --json   # → {"jobId": "task-…", …}
node "$CODEX_HELPER" task --background --cwd "$WT" --prompt-file "$ROUND/prompt-validator.md" --json
#    write both ids to $ROUND/jobs.json and RUN.md BEFORE waiting

# 2. wait — until each job is terminal
node "$CODEX_HELPER" status <job-id> --cwd "$WT" --wait --timeout-ms 900000 --json

# 3. collect — Codex's own text, saved unedited
node "$CODEX_HELPER" result <job-id> --cwd "$WT" --json > "$ROUND/codex-<role>.json"
```

**Use `--background` for the two roles.** A foreground `task --json` returns only
`threadId` and the output — no `jobId` — so nothing could be recorded for a resume
(found by Codex QA in the setup run, round 2). The background launch returns `jobId`.

- `task` **without `--write`** runs Codex in a `read-only` sandbox (seen in the helper:
  `sandbox: request.write ? "workspace-write" : "read-only"`). **`--write` is never used
  for QA.** `/codex:rescue` is never used for QA either: it defaults to write mode.
- `--cwd` sets the folder Codex works in. It must be the worktree that holds the change,
  uncommitted files included — Codex reads the files on disk, not a commit.
- `--prompt-file` carries the role instructions plus the full handoff (`QA_PROTOCOL.md`).
- `--background` queues the job and returns its id; without it the call waits for the
  result. `--json` returns a machine-readable result.
- Other documented `task` flags, not used for QA: `--resume-last` / `--fresh`, `--model`,
  `--effort`.

| Need | Command |
|---|---|
| Job list / one job | `node "$CODEX_HELPER" status [job-id] --cwd "<worktree>" --json` |
| Wait for a job | `node "$CODEX_HELPER" status <job-id> --cwd "<worktree>" --wait --timeout-ms <ms>` |
| A finished job's output | `node "$CODEX_HELPER" result <job-id> --cwd "<worktree>" --json` |
| Stop a job | `node "$CODEX_HELPER" cancel <job-id> --cwd "<worktree>"` |

**Always pass the same `--cwd` that started the job.** The helper files jobs under the
absolute worktree path and looks them up from the caller's current folder by default, so
a coordinator sitting in another checkout would not see a job it started. Record the
worktree path in `RUN.md` next to each job id.

The same things exist as slash commands for a person: `/codex:status`, `/codex:result`,
`/codex:cancel`.

## Routes NOT used for the QA roles, and why
- `/codex:review` — read-only, but takes no custom text, so it cannot carry a role or a
  handoff. Fine as an extra, never as one of the two roles.
- `/codex:adversarial-review [focus]` — read-only and takes focus text. A valid extra pass
  for a design worth challenging. Both review commands are marked
  `disable-model-invocation` in the plugin: as slash commands a person starts them. The
  coordinator can reach the same reviews through the helper (`review`,
  `adversarial-review` subcommands) when one is wanted.
- `/codex:rescue`, `task --write` — let Codex edit files. Not QA.

## QA mode: SEPARATE_CODEX_ROLE_TASKS (prompt-role mode)
Native Codex custom agents were **not** verified: `codex features list` shows
`multi_agent_v2 … stable … false` (off), and the plugin's `task` interface has no option
to pick an agent. Turning the feature on is a user-level change this setup does not make.

So each role is **its own real Codex task**: the coordinator writes `prompt-reviewer.md`
and `prompt-validator.md` (the role text from `QA_PROTOCOL.md` + the handoff) and starts
two `task` runs. `.codex/agents/team_qa_reviewer.toml` and `team_qa_validator.toml` hold
the same role definitions for the day native agents are enabled; today they are not
loaded by anything. Never describe a role as a "spawned native agent".

## What Codex QA can and cannot do here
- **Can:** read every file in the worktree, run read-only commands (`git status`,
  `git diff`, `rg`, `node --check`), reason about the diff and the documents.
- **Cannot (read-only sandbox):** write files, so no `npm run build` (writes `dist/`), no
  Playwright (writes results and a database), no `db:setup`. Network is not assumed.
- So the validator normally reports builds and specs as
  `CLAUDE_EXECUTED_EVIDENCE_REVIEWED`, from the logs in the handoff, and anything it ran
  itself as `CODEX_EXECUTED`. A check that had to be run independently and could not be is
  `BLOCKED`, not passed.
- The sandbox is Codex's own control. The coordinator still fingerprints the tree before
  and after every round (`QA_PROTOCOL.md` §A) and treats any difference as STALE.

## Identifying a job
A background launch returns `jobId` (`task-…`). The finished result carries Codex's
`threadId`. `jobs.json` in the round folder maps role → job id + worktree; the saved
`codex-<role>.json` holds the thread id and Codex's text exactly as returned.

## Reload
New agents and commands under `.claude/` load when a Claude Code session starts in this
repository (or after `/reload-plugins` for plugin changes). The Stop reminder in
`.claude/settings.json` likewise applies to sessions started after it exists there.
