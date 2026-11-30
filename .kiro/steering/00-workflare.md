---
inclusion: always
---

# Workflare — Kiro Steering

The **single source of truth** is `AGENTS.md` at the repository root. Read and follow it at all times.

#[[file:AGENTS.md]]

All versioned rules in `.agents/rules/` are always active:

#[[file:.agents/rules/001-golden-rule.md]]
#[[file:.agents/rules/002-no-destructive.md]]
#[[file:.agents/rules/003-language.md]]
#[[file:.agents/rules/004-mise-only.md]]
#[[file:.agents/rules/005-comments.md]]

## Critical Reminders

- **Language**: Write code, UI, comments, docs, and commits in **English**; reply to the user in **Brazilian Portuguese** unless they write in another language.
- **Task runner**: ALWAYS `mise run <task>` (or `mr <task>`). NEVER `npm`/`pnpm run` for tasks. Manage packages via `pnpm`, never `npm`/`npx`.
- **Git**: NEVER commit or push unless explicitly asked by the user.
- **Destructive commands**: Never run `tofu apply/destroy`, `rm -rf`, `docker system prune`, force-push, or `--no-verify` without explicit chat approval.
- **Scratch files**: Temporary scripts and files belong exclusively in `.tmp/` at the repo root.
