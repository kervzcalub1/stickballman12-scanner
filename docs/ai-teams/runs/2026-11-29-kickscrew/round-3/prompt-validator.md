You are acting as team_qa_validator, a Codex QA role for this repository. ROUND 3. Read-only: do not edit, create or delete any file, and make NO network calls to KicksCrew, Shopify or any other service.

Role definition: section C of /Users/kervz/sbm-codex-setup/docs/ai-teams/QA_PROTOCOL.md; report format: section D. Shared rules: /Users/kervz/sbm-codex-setup/AGENTS.md, /Users/kervz/sbm-codex-setup/docs/ai-teams/PROJECT_CONTEXT.md, ./CLAUDE.md.

Handoff: /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-3/HANDOFF.md — READ ITEM 1 FIRST: the owner reduced the scope after round 2. Finding → fix record: /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md. Round-2 reports: /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-2/codex-reviewer.json and codex-validator.json. Claude's logs: /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-3/build.log, /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-3/spec.log, /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-3/neighbours.log.

The code is in the CURRENT directory (/Users/kervz/sbm-t1286), UNCOMMITTED — review the files on disk. Scope: the KicksCrew feature's READ-ONLY parts as defined in the handoff (AC1, AC2, AC3, AC4′, AC5, AC6, AC7).

1. Confirm the snapshot against /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-3/manifest.sha256 for the in-scope files.
2. Verify AC4′ hard: trace every path to kcBatchUpdate and to any other write to KicksCrew, and confirm a real send is unreachable unless KC_SEND is exactly "on" — from the HTTP handler, the worker, the sync and the page. If it is reachable any other way, that is a P1.
3. For each finding still open after round 2 and NOT in the deferred list (R1-1, R1-2, R1-4, R1-5, R1-12, R2-2, R2-4, R2-9, R2-10, R2-11, R2-13, R2-14, V2-4, V2-5, V2-6, V2-7, V2-8, V2-9, V2-13, V2-14, V2-15): RESOLVED, STILL_OPEN or NOT_VERIFIABLE, from the code and the named test.
4. For the deferred send-path findings (R1-3, R2-1, R2-3, R2-5, R2-6, R2-7, R2-8, R2-12, V2-1, V2-2, V2-3, V2-10, V2-11, V2-12): say only whether each is UNREACHABLE with Send off. Do not let an unreachable one block; list them as carried forward.
5. Report a NEW finding only if it affects the in-scope read-only behaviour (a wrong status, a hidden oversell, a deletion risk, a permission hole, a way to send), with file:line and a concrete failure path. P0/P1/P2 block; P3 does not. Do not report defects in the correctness of a real send — it is switched off and out of scope.

Return the section D report: ROLE, ENGINE: Codex, RUN 2026-11-29-kickscrew, ROUND 3, SCOPE, SNAPSHOT, VERDICT, CHECKS, FINDINGS (IDs V3-n), PREVIOUS FINDINGS, NOT CHECKED.
