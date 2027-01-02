# Agent Guide — workflare

Single source of truth for AI agents working in this repository. Read `SPEC.md` for domain and protocol architecture, and `ROADMAP.md` for phased delivery milestones.

`workflare` is a **Cloudflare-native, multi-user personal & team workspace (Email via IMAPS/SMTPS, Contacts via CardDAV, and Calendar via CalDAV)** built for standard open-protocol providers — with **Migadu** as the primary target. Authentication is enforced at the edge via **Cloudflare Zero Trust (Access)**, and accounts, server presets, aliases, and the **N:N user-to-account access matrix** are configured declaratively via a single Worker secret (`WORKFLARE_CONFIG`) provisioned by **OpenTofu**.

## 🚨 Golden Rules

1. **Local Dev via `Tilt`, One-Shot Tasks via `mise`**: Local development is ALWAYS orchestrated by **Tilt** (`Tiltfile` + `docker-compose.yml`). `mise run dev` is the entry point and only runs `tilt up` (`mise run dev workflare` starts the app alone); NEVER start a dev server from another task or by hand. One-shot tasks (`prepare`, `doctor`, `check`, `lint`, `test`, `build`, `pack`) are **FILE-BASED** in `.config/mise/tasks/` using `:` separators (`mise run check:format`, `mise run check:static:tofu`) — NEVER define tasks in `mise.toml` and **NEVER add `scripts` to `package.json`**.
2. **Tooling Vendor & Config via `mise`**: All developer CLIs (`node`, `pnpm`, `lefthook`, `opentofu`, `tilt`, `cloudflared`, `fd`, `rg`, `sd`, `jq`, `yq`, `xh`, `shellcheck`, `shfmt`, `actionlint`, `gitleaks`, and agent CLIs `claude`, `codex`, `antigravity`/`agy`) and local environment defaults live in `mise.toml` (locked multi-platform in `mise.lock`). Local personal overrides go exclusively in `mise.local.toml` (gitignored) — never `.env`.
3. **Package Manager**: ALWAYS use `pnpm` (`pnpm exec` / `pnpm dlx`, never `npm`/`npx`/`yarn`). Never pin versions when adding dependencies.
4. **Strict TypeScript**: ❌ `any` | ✅ `unknown` + Zod. Prefer `undefined` over `null` across domain and UI code; convert SQLite `null` values at repository boundaries (`value ?? undefined`).
5. **Physical Per-Account Isolation (`AccountDO`)**: Each email/DAV account (`alice@example.com`, `hello@example.com`) maps to **one dedicated Durable Object with embedded SQLite (`AccountDO`)**. Every request to an `AccountDO` MUST pass Worker-level Cloudflare Access JWT verification AND N:N role authorization (`admin` | `member` | `viewer`) derived from `WORKFLARE_CONFIG`.
6. **Privacy & Email Security**: Untrusted HTML email bodies MUST be sanitized (`DOMPurify`) and rendered inside `<iframe sandbox="">` (zero scripts, zero same-origin access), blocking remote images and tracking pixels by default. Never log email bodies, subjects, recipient lists, or passwords.
7. **Infrastructure Safety**: NEVER run `tofu apply`, `tofu destroy`, `cf deploy` (`mise run deploy`, `workflare deploy`), or any other `cf` command that changes remote Cloudflare resources without explicit human approval in chat. `cf deploy --dry-run` sends no API request and is safe. `mise run check:static:tofu` validates the module offline and is safe.
8. **Language & i18n**: Code, identifiers, comments, documentation (`README.md`, `SPEC.md`, `ROADMAP.md`, `AGENTS.md`), and commit messages are in **English** (`.agents/rules/003-language.md`). Product UI is localized across **English (`en`)**, **Portuguese (`pt`)**, and **Spanish (`es`)** via `src/client/i18n/`.
9. **Observability**: Zero `console.log` (`no-console: error` in oxlint). Always use `createLogger('module')` (`src/shared/logger.ts`) with automatic secret redaction.
10. **Error Handling**: Use the **Result pattern** (`Result<T, E>` in `src/shared/result.ts`) for expected protocol, auth, and validation failures; `throw` only for unexpected invariant bugs. Validate all external inputs with **Zod** at boundaries.
11. **Radical Simplicity**: Keep files between 50 and 350 lines; write clear code a junior engineer can follow; avoid speculative abstractions.
12. **Temporary vs. Permanent Scripts**: Temporary agent scratch files belong exclusively in **`.tmp/`** at the repo root (gitignored). Permanent repo scripts live in **`.config/scripts/`** invoked by a `mise` task — never scatter ad-hoc scripts across the repo.
13. **Git Discipline**: Commit, push, and worktree operations happen **only when explicitly requested by the user**. Use Conventional Commits with an optional gitmoji (`✨ feat(mail): ...`). Stage selectively (`git add <file>`), never `git add -A`/`.`, and never bypass hooks (`--no-verify`).
14. **Public Repository**: `workflare` is open source (MIT) and public. Nothing private enters the tree: no real e-mail addresses, company names, internal hostnames, account ids, or absolute paths. Tests, docs, and examples use example data only (`example.com`, `you@example.com`, `workflare.test`).

The always-on rules in `.agents/rules/` (`001-golden-rule`, `002-no-destructive`, `003-language`, `004-mise-only`, `005-comments`) apply together with this list.

## 🌍 Architecture & Territory Map

| Layer | Choice |
|---|---|
| Runtime | **Cloudflare Workers** (`nodejs_compat`) + **Static Assets** (`@cloudflare/vite-plugin`, SPA fallback) + **Durable Objects with SQLite** (`AccountDO`) |
| Worker Config & Deploy | **Cloudflare CLI (`cf`)** + `cloudflare.config.ts` (`cf/config`) — there is no Wrangler and no `wrangler.jsonc`. `cf build` writes Build Output to `.cloudflare/output/v1/`, `cf deploy --prebuilt` deploys it. Durable Objects are declared in `exports` (no migration history) |
| Auth | **Cloudflare Zero Trust (Access)** RS256 JWT verification (`Cf-Access-Jwt-Assertion` against team JWKS); local-only `DEV_ACCESS_EMAIL` fallback when `CF_ACCESS_AUD` is unset in `development` |
| Config | Single JSON secret `WORKFLARE_CONFIG` validated with Zod (`src/shared/config.ts`), exported as `workflare-config.schema.json` |
| Mail Engine | `imapflow` (`cloudflare:sockets` transport, warm connection pooling inside `AccountDO`), `postal-mime` (RFC 5322/MIME parser), custom SMTPS/Submission client (`src/worker/protocols/smtp.ts`) |
| DAV Engine | Phase 2 CardDAV (`cdav.migadu.com`) & Phase 3 CalDAV (`cdav.migadu.com`) over HTTPS WebDAV (`fetch`) cached in `AccountDO` SQLite |
| Frontend | **React 19** + Vite + **TanStack Router & TanStack Query** + **Hono RPC** (`hc<ApiAppType>`) + **shadcn/ui on Base UI** (`@base-ui/react`) + Tailwind CSS v4 + CVA + `lucide-react` |
| Agents | Unified `.agents/` (`rules`, `skills`, `mcp`) mirrored across **Claude** (`.claude/`), **Codex** (`.codex/`), **Antigravity** (`.antigravity/`), and **Kiro** (`.kiro/`) |
| Local Dev | `mise` + `Tilt` + `docker-compose.yml` (**Stalwart** 1.x all-in-one local IMAP/SMTP/CalDAV/CardDAV server, configured on first start by `docker/stalwart/entrypoint.sh`) |
| IaC | `tofu/` — an OpenTofu **module** for one installation (`cloudflare` provider only): Access, custom domain and the Worker secrets. No state, backend or account lives in this repository |

| Path | Purpose |
|---|---|
| `src/shared/` | Isomorphic contracts: `config.ts` (`WORKFLARE_CONFIG` Zod schema + ACL helpers), `types.ts` (API/WS DTOs), `result.ts`, `logger.ts` |
| `src/worker/` | Cloudflare Worker entry (`index.ts`, Hono API + `ApiAppType` RPC), Zero Trust JWT verifier (`auth.ts`), `AccountDO` (`account-do.ts`), SQLite repository (`storage.ts`), IMAP/SMTP/MIME protocol adapters (`protocols/`) |
| `src/client/` | React 19 SPA: TanStack Router (`router.tsx`, `routes/`), persistent shell (`components/layout/`), `components/ui/` (shadcn on Base UI), `components/mail/`, typed Hono RPC client (`lib/api.ts`), hooks, and styles |
| `.config/mise/tasks/` | Hierarchical file-based `mise` tasks (`prepare`, `doctor`, `dev`, `check:*`, `lint:*`, `test`, `build`, `pack`, `deploy`, `upgrade:*`, `update:metadata`, `clean`, `help`) |
| `.config/bin/` | CLI wrappers exposed on `PATH` via `mise` (`mr`, `agy`, `dkc`) |
| `.config/scripts/` | Permanent repository helper scripts (`seed-local.ts`, `write-dev-vars.ts`, `generate-schema.ts`, `build-package.ts`) |
| `src/cli/` | Distributable `workflare` npm CLI (`init`, `check`, `deploy`, `dev`, `print-config`): rewrites the packaged Build Output (`dist/build-output/`) for a `workflare.json` manifest, then runs `cf deploy --prebuilt` or serves it locally with `vite preview` |
| `cloudflare.config.ts` | Worker configuration for this repository (name, bindings, assets routing, `AccountDO` export). Secrets are declared only in `development` mode, so local runs read them from `.dev.vars` and production deploys never require them |
| `tofu/` | OpenTofu module (`*.tf`) that an installation calls from its own infrastructure repository, plus `examples/basic/` (validated by `mise run check:static:tofu`) |
| `test/` | Vitest unit & protocol/ACL tests |

## 🛠️ Common Commands

```bash
mise trust && mise install       # Install pinned toolchain from mise.lock
mise run prepare                 # Converge pnpm deps, +x tasks, lefthook, Worker types (cf workers types), and metadata
mise run help                    # Show primary workflows (pass --all for full task tree)
mise run doctor                  # Diagnose toolchain, agent mirrors, dependencies, hooks, Docker, and WORKFLARE_CONFIG
mise run dev                     # Start full local stack via Tilt (Stalwart Docker + seed + Vite/Worker on :3120)
mise run dev workflare           # Start Vite/Worker only via Tilt (e.g. against mise.local.toml Migadu)
tilt down                        # Stop the stack and remove the Stalwart container
mise run lint                    # Format + autofix lint + typecheck (oxfmt, shfmt, oxlint, tsc)
mise run check                   # Full CI gate: format, static, types, gitleaks, pnpm audit
mise run test                    # Run Vitest suite (builds first when dist/ is missing: the CLI tests use the packaged build)
mise run build                   # Build production SPA + Worker bundle (cf build) + npm CLI/config exports
mise run pack                    # Build npm package tarball into .tmp/
mise run upgrade                 # Upgrade mise toolchain + minor/patch JS dependencies
mise run check:static:tofu       # Validate the OpenTofu module offline (part of check)
```

## 🧪 Tests

**Bug = Test**: every fix starts with a Vitest case in `test/` that fails for the right reason (`new-test` skill). `mise run test` runs the suite; the CLI tests run against the packaged build in `dist/`, so the task builds first when it is missing.

## 🤖 Agent Layer

`AGENTS.md` is the single source; `CLAUDE.md` is a symlink to it, and `.claude/skills` and `.kiro/skills` are symlinks to `.agents/skills`.

| Skill group | Skills in `.agents/skills/` |
|---|---|
| Workflow | `prep`, `check`, `fix`, `commit`, `pre-pr`, `new-task`, `new-test`, `deps-upgrade`, `docs`, `env`, `mcp-setup` |
| Code conventions | `typescript`, `bash`, `error`, `observability`, `frontend` |
| Operations | `sysadmin`, `debug-prod` |

The skills are copies of the personal standard templates; a local change stays local (today: the "Facts are written as literals" bullet in `sysadmin`).

**Guardrails live in four syntaxes** and must change together: `.claude/settings.json`, `.codex/rules/default.rules`, `.antigravity/settings.json`, and `.kiro/agents/workflare.json`. `mise run check:static:guardrails` fails when one of them stops guarding a protected command.

| Tier | Commands |
|---|---|
| Denied | `rm -rf` on `/`, `~`, `.git` · `sudo` · `chmod -R 777` · `chown -R` · `docker system prune` · force push · `--no-verify` / `--no-gpg-sign` · `tofu`/`terraform` `apply` and `destroy` |
| Ask first | `cf deploy` · `cf workers versions create` · `cf workers delete` · `mise run deploy` · `pnpm publish` · `git push` and history-changing git commands |

MCP servers are mirrored in `.mcp.json`, `.codex/config.toml`, and `.agents/mcp_config.json`, with zero secrets at rest (`.agents/mcp/github.sh` reads the token from the environment).

## 📌 Recorded Conventions

- **`update:*` and `upgrade:*` are different groups on purpose.** `update:*` regenerates files derived from sources in the repo (`update:metadata`: `VERSION` → `package.json`, Zod → JSON schemas). `upgrade:*` moves versions forward (`upgrade:tools`, `upgrade:deps`, `upgrade:major`).
- **Kiro is a fourth mirror** next to Claude, Codex, and Antigravity; it follows the same rules, skills, hooks, and guardrails.
- **Everything is in English**, including comments and commits; the gitmoji in a commit message is optional.
- **Formatter**: oxfmt + oxlint only (no Prettier, no ESLint); shell uses shfmt + shellcheck.
- **Local Stalwart is pinned** (`stalwartlabs/stalwart:v1.4.0`) and keeps its configuration in its data store, not in a file: `docker/stalwart/config.json` only points at the store. On the first start `docker/stalwart/entrypoint.sh` applies `settings.json` over JMAP (plain-text IMAP on 143 and submission on 587, which 1.x no longer opens by default) and restarts, because a listener is bound only at startup. The seed script creates the domain and the accounts over JMAP (`x:Domain/set`, `x:Account/set`); the login is the full e-mail address, like Migadu. Changing `settings.json` needs a fresh volume (`docker compose down -v`).
- **Several Tilt sessions**: Tilt listens on port 10350 by default; when another project already holds it, pass a port through the task (`mise run dev -- --port 10351`).
- **Deploy**: `mise run deploy` refuses to run without `WORKFLARE_ALLOW_DEPLOY=yes`, and this repository has nothing to apply: it ships the module, and each installation plans and applies in its own repository.
