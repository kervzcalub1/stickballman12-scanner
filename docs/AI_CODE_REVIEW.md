# Claude builds, Codex reviews

This page was the first version of the review protocol (2026-11-29): person-started
reviews, two rounds at most. The owner replaced it the same day with an automatic loop.

**Current workflow:** [`docs/ai-teams/README.md`](ai-teams/README.md) ·
how Codex is called: [`docs/ai-teams/INTEGRATION.md`](ai-teams/INTEGRATION.md) ·
handoff, roles and verdicts: [`docs/ai-teams/QA_PROTOCOL.md`](ai-teams/QA_PROTOCOL.md).

Installing the plugin (once per person, inside Claude Code):

```text
/plugin marketplace add openai/codex-plugin-cc
/plugin install codex@openai-codex
/reload-plugins
/codex:setup
```
