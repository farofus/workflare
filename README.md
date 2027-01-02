# Workflare

**Cloudflare-native, multi-user Email (IMAP/SMTP), Contacts (CardDAV), and Calendar (CalDAV) workspace** protected by **Cloudflare Zero Trust** and configured declaratively via **OpenTofu**.

Built primarily for **[Migadu](https://migadu.com)** (and compatible with any standard IMAP/SMTP/DAV provider), Workflare gives individuals, families, and teams a fast modern web interface — including **N:N shared mailboxes** — while keeping your mail, contacts, and calendars on standard open protocols so Apple Mail, Thunderbird, iOS, and Android native apps continue working seamlessly.

```mermaid
flowchart LR
  Browser["Browser (React 19 + TanStack Router/Query)"] -->|"HTTPS (Hono RPC) / WSS"| Access["Cloudflare Access (Zero Trust)"]
  Access -->|"Cf-Access-Jwt-Assertion"| Worker["Workflare Worker (Hono + JWT + N:N ACL)"]
  Worker --> DO["AccountDO (1 per account + SQLite/FTS5)"]
  DO <-->|"IMAPS :993 / SMTPS :465"| Mail["imap/smtp.migadu.com"]
  DO <-->|"HTTPS :443 (CardDAV / CalDAV)"| DAV["cdav.migadu.com"]
```

## Highlights

- **Zero Auth Boilerplate**: Delegates human identity (SSO, Google, GitHub, Passkeys, 2FA) to **Cloudflare Zero Trust (Access)**.
- **N:N Users ↔ Accounts**: One user can access multiple accounts in a **Unified Inbox**, and multiple users can collaborate on shared accounts (`hello@`, `billing@`) with `admin`, `member`, and `viewer` roles plus internal `Sent by <user>` attribution and live WebSocket updates.
- **100% Config-as-Secret via OpenTofu**: Accounts, generated 48-char passwords, sender aliases/identities, and user permissions are injected via a single `WORKFLARE_CONFIG` Worker secret (`workflare-config.schema.json`) — zero configuration drift between Migadu, Cloudflare Access, and Workflare.
- **Durable Object Connection Pooling**: Each account runs in its own isolated SQLite Durable Object (`AccountDO`) with **FTS5 full-text search** and warm `ImapFlow` connection reuse over `cloudflare:sockets`.
- **Privacy First**: HTML emails are sanitized with `DOMPurify`, rendered inside `<iframe sandbox="">`, and block remote tracking pixels by default.
- **Multi-Language UI (`en`, `pt`, `es`)**: Built-in English, Portuguese, and Spanish localization with automatic browser locale detection, optional `defaultLocale` in `WORKFLARE_CONFIG`, and instant switcher in the rail and Command Center (`⌘K`).
- **`mise`-Driven Toolchain & Multi-Agent Standard**: All tools, environment defaults, and hierarchical tasks are managed via `mise` (`mise.toml` + `mise.lock`), with unified guardrails across Claude Code, Codex, Antigravity, and Kiro.

## Install as an npm Package (Recommended for Operators)

Install `workflare` in your project or monorepo — no frontend/TypeScript build step required:

```bash
pnpm add -D workflare
pnpm exec workflare init --name my-workflare
pnpm exec workflare check
pnpm exec workflare deploy
```

`workflare deploy` publishes the pre-built Worker with the [Cloudflare CLI (`cf`)](https://developers.cloudflare.com/cf/), which is installed with the package (Node.js 22.19 or later). It authenticates with the `CLOUDFLARE_API_TOKEN` environment variable, or with the profile created by `pnpm exec cf auth login`. Secrets are uploaded together with the new Worker version; `--dry-run` validates the bundle and the secrets file without sending any request, and `--force` uploads from a non-interactive run (CI) even when the Worker was changed remotely.

The Cloudflare Access application, the custom domain and the Worker secrets of an installation are declared with the OpenTofu module in [`tofu/`](./tofu/README.md), called from your own infrastructure repository.

For local development in a consumer repository, orchestrate `workflare dev` directly from your `Tiltfile`. It serves the same pre-built bundle in the local Workers runtime:

```python
local_resource(
    'webmail',
    serve_cmd='./node_modules/.bin/workflare dev --project workflare.json --port 3120',
    readiness_probe=probe(http_get=http_get_action(port=3120, path='/health')),
    links=['http://localhost:3120'],
)
```

## Contributing & Local Repository Development

Prerequisites: [`mise`](https://mise.jdx.dev) and Docker.

```bash
# 1. Install pinned toolchain & prepare workspace (deps, git hooks, Worker types, JSON schemas)
mise trust && mise install
mise run prepare

# 2. Verify environment
mise run doctor

# 3. Launch local Stalwart (IMAP/SMTP/DAV) + seed sample threads + start Workflare on http://localhost:3120
mise run dev        # runs `tilt up`; stop everything with `tilt down`
```

To test locally against **real Migadu mailboxes** without Docker:
1. Copy examples from `mise.local.toml.example` into `mise.local.toml` and fill in your Migadu credentials.
2. Run `mise run dev workflare` and open `http://localhost:3120`.

## One-Shot `mise` Tasks (`mr` = `mise run`)

```bash
mise run help                     # Overview of workflows (or `mise run help --all`)
mise run dev                      # Local stack through Tilt (Stalwart + seed + Vite/Worker)
mise run lint                     # Format + autofix lint + typecheck (oxfmt, shfmt, oxlint, tsc)
mise run check                    # Full CI check: format, static, types, secrets, vuln
mise run test                     # Run Vitest test suite
mise run build                    # Build SPA + Worker bundle + npm CLI/config exports
mise run pack                     # Pack npm release tarball into .tmp/
mise run upgrade                  # Upgrade mise toolchain + minor/patch JS dependencies
mise run check:static:tofu        # Validate the OpenTofu module in tofu/ (part of check)
```

See [`SPEC.md`](./SPEC.md) for the full technical architecture and [`ROADMAP.md`](./ROADMAP.md) for Phase 2 (CardDAV Contacts) and Phase 3 (CalDAV Calendar) milestones.

## License

[MIT](./LICENSE)
