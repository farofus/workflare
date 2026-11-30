---
trigger: always_on
---

# Language & Internationalization

## Code, Comments, Docs, and Commits
- All code identifiers, types, comments, documentation (`README.md`, `SPEC.md`, `ROADMAP.md`, `AGENTS.md`), and commit messages MUST be written in **English**.
- Commit messages follow Conventional Commits with an optional leading gitmoji (e.g. `✨ feat(mail): add unified inbox search` or `feat: add smtp client`).

## Product UI (`en`, `pt`, `es`)
- All user-facing UI strings MUST go through `src/client/i18n/` (`en.ts`, `pt.ts`, `es.ts`) with full TypeScript parity (`satisfies Translations`) across **English (`en`)**, **Portuguese (`pt`)**, and **Spanish (`es`)**.

## User Conversation
- Follow global user rules for chat replies (reply in Brazilian Portuguese unless the user writes in another language).
