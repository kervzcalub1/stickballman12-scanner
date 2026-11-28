---
description: Build a scoped change, automatically loop through Codex QA and fixes, then await human release approval.
argument-hint: "<task>"
---

Read docs/ai-teams/README.md, docs/ai-teams/PROJECT_CONTEXT.md,
docs/ai-teams/INTEGRATION.md, and docs/ai-teams/QA_PROTOCOL.md. Execute the complete automatic workflow
for this request: $ARGUMENTS

If no task was supplied, use a clearly identified active implementation task;
otherwise ask what to build. Do not invent a feature. Automatically route
both Codex QA roles through the installed plugin, pass findings to Claude
for fixes, and repeat until both roles approve the current snapshot.
Then give the brief human summary and wait for explicit push/deploy approval.
