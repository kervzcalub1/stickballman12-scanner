# Claude Development Team + Codex QA Team

Claude builds. Codex reviews. Findings go back to Claude automatically, and the loop
repeats until both Codex roles approve the current code. Then Claude stops and waits for
the owner before anything is pushed or deployed.

| Team | Member | Where it is defined | Does |
|---|---|---|---|
| Claude Development | coordinator (the main Claude session) | this file | Runs the loop, calls Codex, keeps the run record |
| Claude Development | `team-dev-lead` | `.claude/agents/team-dev-lead.md` | Plan, acceptance criteria, risks. Read-only. |
| Claude Development | `team-developer` | `.claude/agents/team-developer.md` | Code, tests, docs, fixes for QA findings |
| Codex QA | `team_qa_reviewer` | `QA_PROTOCOL.md` §B (+ `.codex/agents/`) | Requirements, correctness, regressions, security, data |
| Codex QA | `team_qa_validator` | `QA_PROTOCOL.md` §C (+ `.codex/agents/`) | Acceptance coverage, test evidence, that fixes really fix |

The project's existing specialists (`.claude/agents/`: backend-engineer, frontend-engineer,
db-migration-guardian, integrations-specialist, qa-tester, security-auditor, …) stay
available to the coordinator for build work. **Releases stay with `devops-release`.**
None of them is Codex QA: a Claude agent's review is never reported as a Codex verdict.

Companion files: [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) (project facts and commands) ·
[`INTEGRATION.md`](INTEGRATION.md) (how Codex is called) · [`QA_PROTOCOL.md`](QA_PROTOCOL.md)
(handoff, roles, verdicts) · [`runs/`](runs/) (one folder per run).

## The automatic loop

Applies to every implementation and bug-fix request, with or without `/team-dev`.
It does not apply to questions, planning, setup, or QA-only requests.

1. **Plan.** Fix the scope and the acceptance criteria from the current project documents
   (`CLAUDE.md` → the `docs/context/*.md` chunk). Use `team-dev-lead` when the planning is
   big enough to delegate. Start `runs/<run-id>/RUN.md` with the task and the worktree state.
2. **Build.** `team-developer` (or the coordinator) writes the change, the tests and the
   docs. Never two writers on the same file.
3. **Validate locally.** `npm run build` and the covering specs. Fix what the change broke.
   Record failures that were already there, and never call a blocked gate passed.
4. **Dispatch QA.** Stop editing. Write the round's handoff and fingerprint
   (`QA_PROTOCOL.md` §A). Start **both** Codex roles as read-only tasks (`INTEGRATION.md`).
5. **Wait and collect.** A started job is not a finished review. Wait for the terminal
   result of each, save Codex's own text into the round folder, re-check the fingerprint.
6. **Return findings.** Merge duplicates without losing their evidence or which role said
   it. Then hand them over — no owner in between:
   - *Invocation:* the Agent tool with `subagent_type: "team-developer"`. The prompt gives
     the worktree path, the round's `HANDOFF.md`, the two report files
     (`runs/<run-id>/round-<n>/codex-reviewer.json`, `codex-validator.json`), the list of
     finding IDs to fix, and the checks to re-run. (For a small fix the coordinator may
     make it itself; the record is the same.)
   - *Output:* the developer returns, per finding ID: fixed / rejected-with-reason, the
     files changed, and the exact re-run commands with results.
7. **Fix and retest.** The coordinator writes that return into `RUN.md` under
   "Findings → fixes" and re-runs the checks itself if the developer could not. The same
   table becomes item 8 of the next round's `HANDOFF.md`.
8. **Review again.** New round, new fingerprint, both roles. Repeat while progress is real.
9. **Finish.** When both roles have approved the same current snapshot: confirm the
   fingerprint still matches, write `runs/<run-id>/FINAL.md`, give the summary below, stop.

Do not stop between rounds to ask the owner to run QA, copy findings or approve routine
fixes inside the scope. Do not stop at "implementation finished, QA is next".

**Pause only for:** a real outside blocker, an ambiguity that changes what to build, the
same failure repeating with no progress, a real resource limit (Codex quota), or the owner
interrupting. Then record BLOCKED in the run record with the open findings, what was tried
and the smallest next step. Blocked is never approved.

**After an interruption or in a new session:** read `runs/<run-id>/RUN.md`, check job
status (`INTEGRATION.md`), re-check the fingerprint, and continue from the real state.
Never start a second copy of a running job, and never reuse a stale approval.

## Summary for the owner, and the release gate

After approval, about 150 words at most:

- what changed;
- that Codex QA approved this version — naming `team_qa_reviewer` and `team_qa_validator`;
- the checks that matter and their results;
- accepted limits and non-blocking follow-ups;
- the proposed next action and where it goes.

End with one explicit question for one specific action ("Approve pushing branch X to
GitHub?", "Approve deploying to production?"). If the destination is not known, ask.

**Record the answer.** The owner's reply goes into `RUN.md` under "Release": the action,
the destination, the commit SHA, the fingerprint, the owner's words (quoted) and the date.

**Before the approved action runs**, the reviewed files must be what is actually shipped —
git pushes a commit, not the working tree:

```bash
node docs/ai-teams/fingerprint.mjs "$TMPDIR/release.sha256" --require-clean
```

It must print the approved fingerprint. `--require-clean` fails if any covered file is
modified, staged, deleted or untracked, so a commit that left a reviewed file out cannot
pass. Committing does not change the fingerprint — including committing a reviewed
deletion, which the manifest records as the path's absence; changing a file does.

**No push, pull request, deploy, publish or production `db:setup` before that answer.**
QA approval is approval of the code, not permission to release it; a request to build a
feature is not a request to ship it. When the owner approves an action, do only that
action, through `devops-release` for anything that deploys, and re-check the fingerprint
first. If any reviewed input changed after approval, the approval is stale: re-run the
checks and get both roles' approval again before asking a second time.

## Commands (optional — the loop runs without them)

```text
/team-dev <task>        build → Codex QA → fixes → Codex QA … → summary, then wait
/team-qa [scope|run-id] both Codex roles on a scope; no fixes
/team-status            task, round, open findings, job status, approval freshness
```

## Earlier setup this replaces

`docs/AI_CODE_REVIEW.md` (2026-11-29, first setup) described person-started reviews with a
two-round limit. The owner's later instruction (this setup, same day) makes the loop
automatic with no fixed round limit. Where the two differ, this folder wins.
