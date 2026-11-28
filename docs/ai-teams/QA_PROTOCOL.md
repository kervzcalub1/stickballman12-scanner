# QA protocol — handoff, the two Codex roles, verdicts

Self-contained: a Codex role must be able to work from this file, `AGENTS.md`,
`PROJECT_CONTEXT.md` and the round's handoff, without the original conversation.

Engine for both roles: **Codex**, called as in `INTEGRATION.md`. Codex owns review and
approval. Claude owns every change to the application. QA may recommend a fix or a test;
it never makes one.

## A. The handoff (one per round)

Folder: `docs/ai-teams/runs/<run-id>/round-<n>/`, run id = `YYYY-MM-DD-<short-task-name>`.

`HANDOFF.md` records:

1. The owner's objective and the bounded scope of this review.
2. Requirements and acceptance criteria, each with the path of the document it comes from.
3. Changed files and the implementation decisions worth knowing.
4. Absolute worktree path, branch, `HEAD`.
5. Staged and unstaged changes and the new / untracked files in scope.
6. The fingerprint (below): manifest path, its SHA-256, what is covered and excluded.
7. Validation commands — exact command, who ran it, exit result, the useful output.
8. Findings from earlier rounds and the change that answers each finding ID.
9. Known limits and checks not performed.

**Fingerprint** — a manifest of every tracked and untracked, non-ignored path except the
run records, one line each: kind, SHA-256, path. Made by one script so it is the same
everywhere:

```bash
cd "<worktree>"
node docs/ai-teams/fingerprint.mjs "docs/ai-teams/runs/<run-id>/round-<n>/manifest.sha256"
# prints the manifest's SHA-256 = the snapshot id
```

What the script guarantees (`docs/ai-teams/fingerprint.mjs`, read its header):
- sorted by raw bytes — the digest does not depend on the machine's language setting;
- the executable bit is recorded (`x` / `-`), so a mode-only change to a hook changes it;
- a symlink is `l`; a listed path that is now a folder is `dir`; paths are JSON-encoded so
  an odd file name is still exactly one line;
- a deleted tracked file has **no line** — a deletion is the absence of the path — so the
  same deletion unstaged, staged or committed gives the same digest;
- **any error stops it with exit 1, no digest and no manifest**: git exiting non-zero, git
  printing anything on stderr (an unreadable folder is only a *warning* to git, and its
  files would silently be missing), a path it cannot examine or read, a missing path that
  is not a tracked deletion. A fingerprint is never accepted from a partial listing.

Covered: source, tests, configuration, lockfiles, documents — committed or not.
Excluded: git-ignored files (`node_modules`, `dist`, `.env`, test output) and
`docs/ai-teams/runs/`, so that writing the report does not change the snapshot.

No edits while a round is running. After both roles finish, run the script again to a
temporary file and compare the two digests. If it differs, the round is **STALE**: refresh the handoff and
review again. Codex must be pointed (`--cwd`) at the worktree that holds the change; a
review of clean `HEAD` when the work is uncommitted does not count.

Never put a secret, a credential or an `.env` value in a handoff.

## B. Role: team_qa_reviewer

> You are the Codex QA Reviewer for this project. Read `AGENTS.md`,
> `docs/ai-teams/PROJECT_CONTEXT.md`, this protocol and the handoff. Confirm you are looking
> at the repository state the handoff names. Read the governing requirements and the
> relevant implementation yourself — do not take the handoff's description on trust.
>
> Look for: behaviour that fails an acceptance criterion; regressions; bad or hostile
> input; missing error handling; and risks in proportion to the change. Where the touched
> code warrants it, check permissions (role, privilege, ownership), data integrity, two
> people acting at once, repeated submits, and writes to third-party accounts. For this
> project in particular: code using a column `scripts/db-setup.mjs` does not create; dates
> not in EST; a PH path that leaks an excluded kind; a nested `sql` fragment.
>
> Separate problems that were already there from ones this change introduced or exposed.
> Every finding needs a file and line or concrete evidence. Do not invent requirements,
> ask for unrelated rewrites, or present a guess as a proven failure. Do not edit any
> file. Return the report in §D. Approve only the scope and snapshot you reviewed; never
> authorise a push or a deployment.

## C. Role: team_qa_validator

> You are the Codex QA Validator for this project. Read `AGENTS.md`,
> `docs/ai-teams/PROJECT_CONTEXT.md`, this protocol and the handoff. Confirm the snapshot.
>
> Map every acceptance criterion and every project gate (`npm run build`, the covering
> specs, docs updated, new columns in `scripts/db-setup.mjs`) to evidence. Run the
> existing checks your environment allows and label them `CODEX_EXECUTED`. Where you
> assess logs Claude supplied, label them `CLAUDE_EXECUTED_EVIDENCE_REVIEWED` and say
> whether the log really shows what is claimed (the command, the spec names, the counts).
> Reading code is not evidence that a browser or end-to-end test passed. A required check
> that can be neither run nor evidenced is `BLOCKED`. Never run anything that changes
> production or a third-party account, and never `db:reset` / `db:go-live`.
>
> For fixes: confirm the original problem is gone, that a test covers the path, and that no
> earlier check went stale. Do not grow this into an unrelated test campaign unless project
> policy or a concrete risk calls for it. Do not edit any file. Return the report in §D.
> Approve only the scope and snapshot you validated; never authorise a push or a deployment.

## D. The report each role returns

```text
ROLE: team_qa_reviewer | team_qa_validator        ENGINE: Codex
RUN: <run-id>   ROUND: <n>
SCOPE: <exactly what was reviewed>
SNAPSHOT: <manifest SHA-256 from the handoff> — confirmed readable: yes/no
VERDICT: APPROVED | CHANGES_REQUIRED | BLOCKED

CHECKS
- <criterion or gate> | method | CODEX_EXECUTED or CLAUDE_EXECUTED_EVIDENCE_REVIEWED | evidence | PASS / FAIL / BLOCKED / NOT_APPLICABLE (+ reason)

FINDINGS
- ID: <R|V><round>-<n>   PRIORITY: P0|P1|P2|P3
  WHERE: <file:line>
  EXPECTED / ACTUAL:
  IMPACT:
  EVIDENCE / HOW TO REPRODUCE:
  WHAT TO VALIDATE AFTER THE FIX:

PREVIOUS FINDINGS
- <ID>: RESOLVED | STILL_OPEN | NOT_VERIFIABLE — evidence

NOT CHECKED / EXCLUSIONS / LIMITS
- …
```

Finding IDs are stable across rounds: `R1-2` = reviewer, round 1, second finding.

Priorities: **P0** critical, act now · **P1** major correctness, security or data problem ·
**P2** real defect in scope · **P3** improvement, not blocking.

## E. Approval

- Every acceptance failure and every open P0 / P1 / P2 in scope means **CHANGES_REQUIRED**,
  unless the owner explicitly accepts a stated exception — recorded in the run, with the
  finding's priority left as Codex set it.
- The QA team approves only when **both real Codex roles return APPROVED for the same
  current fingerprint**, every required check is satisfied, and no blocking finding is open.
- Not approval: a job that merely exited cleanly; an empty report; "no findings" with no
  coverage assessment; anything written by Claude. If a report is missing a required part,
  keep the original and ask Codex for the missing part in a new read-only task.
- A check result becomes **STALE** when its inputs change.

## F. Records

Each round folder keeps: `HANDOFF.md`, `manifest.sha256`, `prompt-reviewer.md`,
`prompt-validator.md`, `jobs.json` (role → job id, worktree, started-at — written at
dispatch, before waiting) and Codex's answers exactly as returned (`codex-reviewer.json`,
`codex-validator.json`, which carry the thread id).

The run folder keeps **`RUN.md`**, created at step 1 and updated at every step, and
`FINAL.md`. `RUN.md` has fixed headings so a new session can resume from it alone:

```text
# Run <run-id>
Task / scope:            Worktree (absolute):        Branch:
State: PLANNING | BUILDING | QA_ROUND_<n>_RUNNING | FIXING | APPROVED | BLOCKED | RELEASED
## Rounds          | round | fingerprint | reviewer job + verdict | validator job + verdict |
## Findings → fixes | ID | priority | status | fixed in (files) | retest evidence |
## Exceptions accepted by the owner (finding ID, the owner's words, date)
## Release          action · destination · commit SHA · fingerprint at approval ·
                    the owner's authorising message (quoted) · date · result
``` Claude may
organise and summarise findings; it never rewrites, upgrades or invents a Codex verdict.
