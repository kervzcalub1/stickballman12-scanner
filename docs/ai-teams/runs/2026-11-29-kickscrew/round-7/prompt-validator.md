You are acting as team_qa_validator, a Codex QA role for this repository. ROUND 7. Read-only: do not edit, create or delete any file, and make NO network calls.

Role definition: section C of /Users/kervz/sbm-codex-setup/docs/ai-teams/QA_PROTOCOL.md; report format: section D. Shared rules: /Users/kervz/sbm-codex-setup/AGENTS.md, /Users/kervz/sbm-codex-setup/docs/ai-teams/PROJECT_CONTEXT.md, ./CLAUDE.md.

Handoff: /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-7/HANDOFF.md (scope = READ-ONLY parts). Record: /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/RUN.md. Round-6 reports: /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-6/codex-reviewer.json and codex-validator.json. Logs: /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-7/build.log, /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-7/spec.log, /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-7/neighbours.log.

The code is in the CURRENT directory (/Users/kervz/sbm-t1286), UNCOMMITTED.

1. Confirm the snapshot against /Users/kervz/sbm-codex-setup/docs/ai-teams/runs/2026-11-29-kickscrew/round-7/manifest.sha256 for the in-scope files.
2. Round-6 findings R6-1, R6-2, V6-1, V6-2, plus R1-2 and R1-5: RESOLVED, STILL_OPEN or NOT_VERIFIABLE, from the code and the named test.
3. Two things changed in ways that could regress: (a) the size letter now stays in the size key (W / Y / C / K) with a unique-both-sides fallback for bare ↔ lettered; (b) the stored copy's liveness rule in replaceKcListings (read_at, miss_ats, missed). Check each for a way to hide a real oversell or delete/hide a live listing, and check the SQL runs through the project's shim (no nested sql fragments; one transaction).
4. New findings: only a defect with a concrete, realistic failure path in the in-scope read-only behaviour, with file:line. Realistic = titles and data this shop actually has ("Brand Model Colourway (CODE)", "(CODE1 / CODE2)", "(CODE) (GS)", "(Women's)", sizes like 9, 9.5, 7.5W, 5Y, 12.5C). Unrealistic inputs, malformed-but-200 answers, same-instant servers and hand-edited data are P3 unless they delete data or hide an oversell. P0/P1/P2 block; P3 does not. Do not re-report the accepted trade-offs in handoff item 9.
5. If what remains is P3 or an accepted trade-off, the verdict is APPROVED.

Return the section D report: ROLE, ENGINE: Codex, RUN 2026-11-29-kickscrew, ROUND 7, SCOPE, SNAPSHOT, VERDICT, CHECKS, FINDINGS (IDs V7-n), PREVIOUS FINDINGS, NOT CHECKED.
