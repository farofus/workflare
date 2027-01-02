# Workflare Roadmap (`ROADMAP.md`)

## Phase 1 — Foundation, Zero Trust, OpenTofu & Multi-User Mail (Current MVP)

- [x] **Repository & Guardrails**: Personal standard (`AGENTS.md`, `.agents/`, `mise` file-based tasks, `oxlint` + `oxfmt`, `lefthook`, `gitleaks`, CI workflow).
- [x] **Declarative Configuration (`WORKFLARE_CONFIG`)**: Zod schema (`servers`, `accounts`, `identities`, N:N `users` roles) + generated `workflare-config.schema.json`.
- [x] **Infrastructure (`tofu/`)**: OpenTofu module for one installation: Cloudflare Zero Trust Access application + user policy synced with the access matrix, Worker custom domain, and the Worker secrets as an output for `workflare deploy --secrets-file`. Mailboxes come from whatever stack creates them.
- [x] **Local Testbed**: Docker Compose + Tilt running local **Stalwart** server with automated seed (`alice@`, `bob@`, shared `hello@`, read-only `billing@`, sample threads).
- [x] **Zero Trust Auth & N:N ACL**: `Cf-Access-Jwt-Assertion` RS256 JWKS verification + safe local dev switcher + per-account role enforcement (`admin` | `member` | `viewer`).
- [x] **`AccountDO` Mail Engine**: SQLite storage + FTS5 full-text search, warm-pooled `ImapFlow` client over `cloudflare:sockets`, `postal-mime` body/attachment parser, RFC 5322 MIME builder + SMTPS/Submission client, `sent_by_user` shared-inbox attribution, and live WebSocket updates.
- [x] **Mail Web UI**: React 19 + shadcn/Base UI + Tailwind v4 workspace with Unified Inbox, Account Switcher, folder navigation, FTS5 search, keyboard shortcuts (`c`, `r`, `e`, `s`, `u`, `#`, `j`/`k`), sandboxed HTML reader with tracking-pixel blocker, attachment downloads, and multi-identity composer.

---

## Phase 2 — Contacts Module (CardDAV on `cdav.migadu.com`)

- [x] **CardDAV Protocol Adapter (`src/worker/protocols/carddav.ts`)**: WebDAV `PROPFIND` discovery (`/.well-known/carddav` -> addressbook home), `addressbook-query` sync, `PUT`/`DELETE` with `If-Match` `ETag` concurrency control.
- [x] **vCard 3.0 / 4.0 Parser & Serializer**: Parse names, multiple emails, phones, organizations, titles, and notes into `AccountDO` SQLite `contacts` + FTS5 index.
- [x] **Contacts UI & Composer Autocomplete**: Dedicated Contacts view (list, search, create/edit/delete vCards across personal and shared accounts) + instant recipient autocomplete in Mail composer `To`/`Cc`/`Bcc`.

---

## Phase 3 — Calendar Module (CalDAV on `cdav.migadu.com`)

- [x] **CalDAV Protocol Adapter (`src/worker/protocols/caldav.ts`)**: Calendar discovery, `calendar-query` reports, `ETag`-safe event creation/updates/deletes over HTTPS `fetch()`.
- [x] **iCalendar (`.ics`) & Recurrence Engine**: Parse/generate `VEVENT` + `RRULE` occurrences and time zones into `AccountDO` SQLite `calendar_events`.
- [x] **Calendar UI**: Month and agenda views overlaying multiple personal/shared calendars with account colors and full event creation/editing.

---

## Phase 4 — Background Sync, Sieve Filters & Polish

- [ ] **Durable Object Alarms & Web Push**: Optional periodic background sync via DO Alarms + VAPID Web Push notifications for new VIP/Inbox arrivals.
- [ ] **Drafts Sync & Rich Formatting**: Two-way IMAP `Drafts` folder synchronization + lightweight Markdown/rich-text composer toolbar.
- [ ] **ManageSieve Rules (Migadu `:4190`)**: Server-side vacation responder and inbox filter rules editor for `admin` users.
