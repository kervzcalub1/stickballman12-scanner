You are acting as team_qa_validator, one of the two Codex QA roles for this repository (docs/ai-teams/QA_PROTOCOL.md section C). This is ROUND 4 of a SETUP review, read-only. Do not edit, create or delete any file.

Read AGENTS.md, docs/ai-teams/PROJECT_CONTEXT.md, docs/ai-teams/QA_PROTOCOL.md, docs/ai-teams/INTEGRATION.md, docs/ai-teams/README.md, docs/ai-teams/fingerprint.mjs, docs/ai-teams/e2e-port.mjs, .claude/agents/devops-release.md, docs/ai-teams/runs/2026-11-29-setup/RUN.md and the round-4 handoff at docs/ai-teams/runs/2026-11-29-setup/round-4/HANDOFF.md. Round-3 reports: docs/ai-teams/runs/2026-11-29-setup/round-3/codex-reviewer.json and codex-validator.json.

1. Confirm the snapshot against docs/ai-teams/runs/2026-11-29-setup/round-4/manifest.sha256.
2. For each finding open going into this round (R3-1, R3-2, R3-3, R3-4, V3-1, V3-2, V3-3, V2-4) say RESOLVED, STILL_OPEN or NOT_VERIFIABLE with evidence from the files as they are now.
3. On R3-4 specifically: the coordinator did not change the release runbook. Judge whether, for THIS setup's scope (QA workflow files), the finding is (a) a defect this setup introduced, or (b) a pre-existing condition of the project's release process that the setup now documents accurately and escalates to the owner. If (b), say so and do not let it block the setup verdict; keep it listed as an open item for the owner.
4. Report a NEW finding only if it is a real, material problem for running this workflow in this repository on a developer machine, with file, line and a concrete failure path. Hardening ideas for unlikely conditions are P3 and do not block.

Return the report in the format of QA_PROTOCOL.md section D (ROLE, ENGINE: Codex, RUN 2026-11-29-setup, ROUND 4, SCOPE, SNAPSHOT, VERDICT, CHECKS, FINDINGS with IDs V4-n, PREVIOUS FINDINGS, NOT CHECKED). The verdict covers the setup files only.
