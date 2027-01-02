# Run 2026-11-29-setup

Task / scope: set up the Claude Development Team + Codex QA Team workflow (owner's
`SETUP_DEV_QA_TEAMS.md`). Setup files only — no application change.
Worktree (absolute): /Users/kervz/sbm-codex-setup        Branch: chore/codex-qa-setup (off origin/main 7ee918d)
State: APPROVED (setup files) — nothing committed, pushed or deployed

## Rounds

| round | fingerprint | reviewer (thread · verdict) | validator (thread · verdict) |
|---|---|---|---|
| 1 | 8cea950d…4c7c67 (shell recipe, superseded) | 01a223ae-7d65-7a41-b66b-3495c79f3090 · CHANGES_REQUIRED | 01a223ae-7d58-7782-afdd-a1bf179acc8d · CHANGES_REQUIRED |
| 2 | 1a0cb8f2…f4ee27a (fingerprint.sh, superseded) | 01a223b3-122e-7541-bafa-76836590fb42 · CHANGES_REQUIRED | 01a223b3-1198-7bd0-bcdb-ead8550dec37 · CHANGES_REQUIRED |
| 3 | 14d29ef5…a6503e0f | job task-mx0tvrjk-u4qmee · CHANGES_REQUIRED | job task-mx0tvrr9-t2b725 · CHANGES_REQUIRED |
| 4 | b6eb11f1…a21a0b2b6 | job task-mx0u2ff7-jie5s5 · **APPROVED** | job task-mx0u2fna-h1y2h0 · **APPROVED** |

Rounds 1–2 were dispatched in the foreground, which returns a thread id but no job id
(finding R2-1 / V2-3). Round 3 on uses the background route and records job ids.

## Findings → fixes

| ID | P | Status | Fixed in | Evidence |
|---|---|---|---|---|
| R1-1 / V1-1 locale-dependent sort | P2 | fixed r2, confirmed RESOLVED by both roles | fingerprint script | same digest under two locales |
| R1-2 mode not in fingerprint | P2 | fixed r2, RESOLVED | fingerprint script | `x` on deploy-route.sh |
| R1-3 / V1-4 test isolation overstated | P2 | fixed r2, RESOLVED | PROJECT_CONTEXT.md, AGENTS.md | text |
| R1-4 bare INTEGRATION.md path | P3 | fixed r2, RESOLVED | .claude/commands/team-*.md | text |
| V1-3 job lookup without --cwd | P2 | fixed r2, RESOLVED | INTEGRATION.md | helper accepts --cwd |
| V1-2 digest from a partial manifest | P2 | fixed r3, RESOLVED | fingerprint.mjs (rewrite) | unreadable file → exit 1, no digest |
| R2-1 / V2-3 foreground dispatch gives no job id | P2 | fixed r3, RESOLVED by both roles | INTEGRATION.md (background dispatch), QA_PROTOCOL.md §F (jobs.json) | round 3 dispatched that way |
| R2-2 / V2-1 `grep … \|\| true` hides filter errors | P2 | fixed r3, RESOLVED by both roles | fingerprint.mjs (no shell pipeline; git errors throw) | — |
| V2-2 newline in a path breaks one-line-per-entry | P2 | fixed r3, RESOLVED by both roles | fingerprint.mjs (JSON-encoded paths) | newline path → 1 line |
| R2-3 no concrete invocation for the fix step | P2 | fixed r3, RESOLVED by both roles | README.md steps 6–7 | text |
| R2-4 RUN.md missing for this run | P2 | fixed r3, RESOLVED by both roles | this file; QA_PROTOCOL.md §F template | — |
| R2-5 release check could pass for a commit missing reviewed files; owner's answer not recorded | P2 | fixed r3, RESOLVED by both roles | fingerprint.mjs `--require-clean`; README.md release gate; RUN.md "Release" | uncommitted tree → exit 1 |
| V2-4 port preflight ignores E2E_PORT | P2 | STILL_OPEN after r3 (.env-only override) → fixed r4 | PROJECT_CONTEXT.md, AGENTS.md | text |
| R3-1 / V3-1 git warns about an unreadable folder and exits 0 | P2 | fixed r4, RESOLVED by both roles | fingerprint.mjs (any git stderr = failure) | unreadable dir → exit 1 |
| R3-2 / V3-2 staging an approved deletion changed the digest | P2 | fixed r4, RESOLVED by both roles | fingerprint.mjs (a deletion has no line), QA_PROTOCOL.md, README.md | unstaged = staged digest |
| R3-3 / V3-3 release runbook did not allow root AGENTS.md | P2 | fixed r4, RESOLVED by both roles | .claude/agents/devops-release.md (one word added to the allow-list) | text |
| V2-4 (.env-only E2E_PORT) | P2 | fixed r4, RESOLVED by both roles | docs/ai-teams/e2e-port.mjs; PROJECT_CONTEXT.md, AGENTS.md | env / .env / default → 6199 / 6199 / 5189 |
| R3-4 runbook merges before prod db:setup | P2 | OPEN FOR THE OWNER — both roles classed it pre-existing and non-blocking for the setup; recorded in PROJECT_CONTEXT.md | — | — |

## Exceptions accepted by the owner
None.

## Release
Not requested. Nothing committed, pushed or deployed.
