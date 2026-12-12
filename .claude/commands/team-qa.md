---
description: Run both real Codex QA roles on a specified scope without implementing fixes.
argument-hint: "[scope or run-id]"
---

Read docs/ai-teams/README.md, docs/ai-teams/INTEGRATION.md, and
docs/ai-teams/QA_PROTOCOL.md. Review this scope:
$ARGUMENTS

If no scope is given, use the current task's changes. If no task or changes
exist, ask for the intended review scope rather than claiming the whole
application passed. Invoke both Codex QA roles through the verified plugin,
collect completed results, and report the current snapshot and findings.
This explicitly requested QA-only command does not authorize source fixes,
GitHub pushes, or deployment. The normal development loop handles automatic
fixes when implementation work is requested.
