# Workflare

**Cloudflare-native, multi-user Email (IMAP/SMTP), Contacts (CardDAV), and Calendar (CalDAV) workspace** protected by **Cloudflare Zero Trust** and configured declaratively via **OpenTofu**.

Built primarily for **[Migadu](https://migadu.com)** (and compatible with any standard IMAP/SMTP/DAV provider), Workflare gives individuals, families, and teams a fast modern web interface — including **N:N shared mailboxes** — while keeping your mail, contacts, and calendars on standard open protocols so Apple Mail, Thunderbird, iOS, and Android native apps continue working seamlessly.

```mermaid
flowchart LR
  Browser["Browser (React 19 + Base UI)"] -->|"HTTPS / WSS"| Access["Cloudflare Access (Zero Trust)"]
  Access -->|"Cf-Access-Jwt-Assertion"| Worker["Workflare Worker (JWT + N:N ACL)"]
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
- **`mise`-Driven Toolchain & Multi-Agent Standard**: All tools, environment defaults, and hierarchical tasks are managed via `mise` (`mise.toml` + `mise.lock`), with unified guardrails across Claude Code, Codex, Antigravity, and Kiro.

## Quickstart (Local Development)

Prerequisites: [`mise`](https://mise.jdx.dev) and Docker.

```bash
# 1. Install pinned toolchain & prepare workspace (deps, git hooks, Worker types, schema)
mise trust && mise install
mise run prepare

# 2. Verify environment
mise run doctor

# 3. Launch local Stalwart (IMAP/SMTP/DAV) + seed sample threads + start Workflare on http://localhost:3120
mise run dev
```

To test locally against **real Migadu mailboxes** without Docker:
1. Copy examples from `mise.local.toml.example` into `mise.local.toml` and fill in your Migadu credentials.
2. Run `mise run devx:serve` and open `http://localhost:3120`.

## Workflows (`mr` = `mise run`)

```bash
mise run help                     # Overview of workflows (or `mise run help --all`)
mise run lint                     # Format + autofix lint + typecheck (oxfmt, shfmt, oxlint, tsc)
mise run check                    # Full CI check: format, static, types, secrets, vuln
mise run test                     # Run Vitest test suite
mise run build                    # Build production SPA + Worker bundle
mise run upgrade                  # Upgrade mise toolchain + minor/patch JS dependencies
mise run //sysadmin:tofu:validate # Validate OpenTofu stack in sysadmin/tofu/workspace
mise run //sysadmin:tofu:plan prod
```

See [`SPEC.md`](./SPEC.md) for the full technical architecture and [`ROADMAP.md`](./ROADMAP.md) for Phase 2 (CardDAV Contacts) and Phase 3 (CalDAV Calendar) milestones.
