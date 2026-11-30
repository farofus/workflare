# Agent Guide — workflare

Single source of truth for AI agents working in this repository (modeled on `biblebox`). Read `SPEC.md` for domain and protocol architecture, and `ROADMAP.md` for phased delivery milestones.

`workflare` is a **Cloudflare-native, multi-user personal & team workspace (Email via IMAPS/SMTPS, Contacts via CardDAV, and Calendar via CalDAV)** built for standard open-protocol providers — with **Migadu** as the primary target. Authentication is enforced at the edge via **Cloudflare Zero Trust (Access)**, and accounts, server presets, aliases, and the **N:N user-to-account access matrix** are configured declaratively via a single Worker secret (`WORKFLARE_CONFIG`) provisioned by **OpenTofu**.

## 🚨 Golden Rules

1. **Local Dev via `Tilt`, One-Shot Tasks via `mise`**: Local development is ALWAYS orchestrated by **Tilt** (`tilt up` or `tilt up workflare` via `Tiltfile`), NEVER via `mise` `dev` tasks. One-shot tasks (`prepare`, `doctor`, `check`, `lint`, `test`, `build`, `pack`, `tofu:*`) are **FILE-BASED** in `.config/mise/tasks/` and `sysadmin/.config/mise/tasks/` using `:` separators (`mise run check:format`, `mise run //sysadmin:tofu:validate`) — NEVER define tasks in `mise.toml` and **NEVER add `scripts` to `package.json`**.
2. **Tooling Vendor & Config via `mise`**: All developer CLIs (`node`, `pnpm`, `lefthook`, `opentofu`, `tilt`, `cloudflared`, `fd`, `rg`, `sd`, `jq`, `yq`, `xh`, `shellcheck`, `shfmt`, `actionlint`, `gitleaks`, and agent CLIs `claude`, `codex`, `antigravity`/`agy`) and local environment defaults live in `mise.toml` (locked multi-platform in `mise.lock`). Local personal overrides go exclusively in `mise.local.toml` (gitignored) — never `.env`.
3. **Package Manager**: ALWAYS use `pnpm` (`pnpm exec` / `pnpm dlx`, never `npm`/`npx`/`yarn`). Never pin versions when adding dependencies.
4. **Strict TypeScript**: ❌ `any` | ✅ `unknown` + Zod. Prefer `undefined` over `null` across domain and UI code; convert SQLite `null` values at repository boundaries (`value ?? undefined`).
5. **Physical Per-Account Isolation (`AccountDO`)**: Each email/DAV account (`alice@example.com`, `hello@example.com`) maps to **one dedicated Durable Object with embedded SQLite (`AccountDO`)**. Every request to an `AccountDO` MUST pass Worker-level Cloudflare Access JWT verification AND N:N role authorization (`admin` | `member` | `viewer`) derived from `WORKFLARE_CONFIG`.
6. **Privacy & Email Security**: Untrusted HTML email bodies MUST be sanitized (`DOMPurify`) and rendered inside `<iframe sandbox="">` (zero scripts, zero same-origin access), blocking remote images and tracking pixels by default. Never log email bodies, subjects, recipient lists, or passwords.
7. **Infrastructure Safety**: NEVER run `tofu apply`, `tofu destroy`, or `wrangler deploy` without explicit human approval in chat. `mise run //sysadmin:tofu:validate` and `mise run //sysadmin:tofu:plan` are safe read-only operations.
8. **Language & i18n**: Code, identifiers, comments, documentation (`README.md`, `SPEC.md`, `ROADMAP.md`, `AGENTS.md`), and commit messages are in **English** (`.agents/rules/003-language.md`). Product UI is localized across **English (`en`)**, **Portuguese (`pt`)**, and **Spanish (`es`)** via `src/client/i18n/`.
9. **Observability**: Zero `console.log` (`no-console: error` in oxlint). Always use `createLogger('module')` (`src/shared/logger.ts`) with automatic secret redaction.
10. **Error Handling**: Use the **Result pattern** (`Result<T, E>` in `src/shared/result.ts`) for expected protocol, auth, and validation failures; `throw` only for unexpected invariant bugs. Validate all external inputs with **Zod** at boundaries.
11. **Radical Simplicity**: Keep files between 50 and 350 lines; write clear code a junior engineer can follow; avoid speculative abstractions.
12. **Temporary vs. Permanent Scripts**: Temporary agent scratch files belong exclusively in **`.tmp/`** at the repo root (gitignored). Permanent repo scripts live in **`.config/scripts/`** invoked by a `mise` task — never scatter ad-hoc scripts across the repo.
13. **Git Discipline**: Commit, push, and worktree operations happen **only when explicitly requested by the user**. Use Conventional Commits with an optional gitmoji (`✨ feat(mail): ...`). Stage selectively (`git add <file>`), never `git add -A`/`.`, and never bypass hooks (`--no-verify`).

## 🌍 Architecture & Territory Map

| Layer | Choice |
|---|---|
| Runtime | **Cloudflare Workers** (`nodejs_compat`) + **Static Assets** (`@cloudflare/vite-plugin`, SPA fallback) + **Durable Objects with SQLite** (`AccountDO`) |
| Auth | **Cloudflare Zero Trust (Access)** RS256 JWT verification (`Cf-Access-Jwt-Assertion` against team JWKS); local-only `DEV_ACCESS_EMAIL` fallback when `CF_ACCESS_AUD` is unset in `development` |
| Config | Single JSON secret `WORKFLARE_CONFIG` validated with Zod (`src/shared/config.ts`), exported as `workflare-config.schema.json` |
| Mail Engine | `imapflow` (`cloudflare:sockets` transport, warm connection pooling inside `AccountDO`), `postal-mime` (RFC 5322/MIME parser), custom SMTPS/Submission client (`src/worker/protocols/smtp.ts`) |
| DAV Engine | Phase 2 CardDAV (`cdav.migadu.com`) & Phase 3 CalDAV (`cdav.migadu.com`) over HTTPS WebDAV (`fetch`) cached in `AccountDO` SQLite |
| Frontend | **React 19** + Vite + **TanStack Router & TanStack Query** + **Hono RPC** (`hc<ApiAppType>`) + **shadcn/ui on Base UI** (`@base-ui/react`) + Tailwind CSS v4 + CVA + `lucide-react` |
| Agents | Unified `.agents/` (`rules`, `skills`, `mcp`) mirrored across **Claude** (`.claude/`), **Codex** (`.codex/`), **Antigravity** (`.antigravity/`), and **Kiro** (`.kiro/`) |
| Local Dev | `mise` + `Tilt` + `docker-compose.yml` (**Stalwart** all-in-one local IMAP/SMTP/CalDAV/CardDAV server) |
| IaC | `sysadmin/tofu/workspace` — OpenTofu (`cloudflare`, `cloudflareext`, `metio/migadu`, `random`) |

| Path | Purpose |
|---|---|
| `src/shared/` | Isomorphic contracts: `config.ts` (`WORKFLARE_CONFIG` Zod schema + ACL helpers), `types.ts` (API/WS DTOs), `result.ts`, `logger.ts` |
| `src/worker/` | Cloudflare Worker entry (`index.ts`, Hono API + `ApiAppType` RPC), Zero Trust JWT verifier (`auth.ts`), `AccountDO` (`account-do.ts`), SQLite repository (`storage.ts`), IMAP/SMTP/MIME protocol adapters (`protocols/`) |
| `src/client/` | React 19 SPA: TanStack Router (`router.tsx`, `routes/`), persistent shell (`components/layout/`), `components/ui/` (shadcn on Base UI), `components/mail/`, typed Hono RPC client (`lib/api.ts`), hooks, and styles |
| `.config/mise/tasks/` | Hierarchical file-based one-shot `mise` tasks (`prepare`, `check:*`, `lint:*`, `upgrade:*`, `update:metadata`, `doctor`, `test`, `build`, `pack`) |
| `.config/bin/` | CLI wrappers exposed on `PATH` via `mise` (`mr`, `agy`, `dkc`) |
| `.config/scripts/` | Permanent repository helper scripts (`seed-local.ts`, `write-dev-vars.ts`, `generate-schema.ts`, `build-package.ts`) |
| `src/cli/` | Distributable `workflare` npm CLI (`init`, `check`, `deploy`, `dev`, `print-wrangler-config`) |
| `sysadmin/` | OpenTofu stack (`tofu/workspace/*.tf`) + `mise` tasks (`tofu:validate`, `tofu:plan`, `tofu:apply` guard) |
| `test/` | Vitest unit & protocol/ACL tests |

## 🛠️ Common Commands

```bash
mise trust && mise install       # Install pinned toolchain from mise.lock
mise run prepare                 # Converge pnpm deps, +x tasks, lefthook, wrangler types, and metadata
mise run help                    # Show primary workflows (pass --all for full task tree)
mise run doctor                  # Diagnose local environment, ports, and WORKFLARE_CONFIG
tilt up                          # Start full local stack via Tilt (Stalwart Docker + seed + Vite/Worker on :3120)
tilt up workflare                # Start Vite/Worker only via Tilt (e.g. against mise.local.toml Migadu)
mise run lint                    # Format + autofix lint + typecheck (oxfmt, shfmt, oxlint, tsc)
mise run check                   # Full CI gate: format, static, types, gitleaks, pnpm audit
mise run test                    # Run Vitest suite
mise run build                   # Build production SPA + Worker bundle + npm CLI/config exports
mise run pack                    # Build npm package tarball into .tmp/
mise run upgrade                 # Upgrade mise toolchain + minor/patch JS dependencies
mise run //sysadmin:tofu:validate # Validate OpenTofu stack offline
```
