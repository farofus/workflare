# Workflare Technical Specification (`SPEC.md`)

## 1. Vision & Core Principles

**Workflare** is a multi-user, edge-deployed web client for **Email (IMAP/SMTP)**, **Contacts (CardDAV)**, and **Calendar (CalDAV)** running 100% on **Cloudflare Workers + Durable Objects**, designed first for **Migadu** (and compatible with any standards-compliant mail/DAV server).

Unlike self-hosted mail servers or Cloudflare Email Routing silos that lock data into proprietary D1 tables and break native mobile/desktop clients, Workflare acts strictly as a **stateful edge client** over open protocols:
- **Migadu remains the system of record**: Apple Mail, Thunderbird, iOS Calendar/Contacts, and DAVx5 continue working natively alongside Workflare.
- **Zero application-owned auth database**: Human authentication is delegated entirely to **Cloudflare Zero Trust (Access)** at the edge.
- **100% Declarative Config-as-Secret**: Servers, accounts, passwords, sender identities, and the **N:N user ↔ account access matrix** live in a single JSON secret (`WORKFLARE_CONFIG`) assembled and pushed by **OpenTofu**.
- **Physical Per-Account Isolation & Connection Pooling**: Each account (`alice@example.com`, `hello@example.com`) runs inside its own SQLite-backed Durable Object (`AccountDO`), serializing IMAP commands, reusing warm TLS sockets, and broadcasting real-time state updates over WebSockets to all connected teammates.

---

## 2. System Architecture

```mermaid
flowchart LR
  User["User Browser (React 19 + TanStack Router/Query)"] -->|"HTTPS (Hono RPC) / WSS"| Access["Cloudflare Access (Zero Trust)"]
  Access -->|"Cf-Access-Jwt-Assertion"| Worker["Workflare Worker (Hono + JWT + N:N ACL)"]
  Worker -->|"Account RPC / WS"| DO1["AccountDO (alice@example.com + SQLite/FTS5)"]
  Worker -->|"Account RPC / WS"| DO2["AccountDO (hello@example.com + SQLite/FTS5)"]
  DO1 <-->|"IMAPS :993 / SMTPS :465"| MigaduMail["imap/smtp.migadu.com"]
  DO2 <-->|"IMAPS :993 / SMTPS :465"| MigaduMail
  DO1 <-->|"HTTPS :443 WebDAV"| MigaduDAV["cdav.migadu.com (CardDAV / CalDAV)"]
```

---

## 3. Authentication & N:N Authorization Model

### 3.1 Edge Identity (`Cf-Access-Jwt-Assertion`)
1. Every `/api/*` and `/ws/*` request carries the `Cf-Access-Jwt-Assertion` header injected by Cloudflare Access.
2. When `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` are configured, the Worker fetches and caches public RS256 keys from `https://<CF_ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs` and verifies signature, `aud`, `iss`, `exp`, and `nbf` via WebCrypto (`jose`).
3. **Local Development Bypass**: Only when `CF_ACCESS_AUD` is empty AND `ENVIRONMENT === "development"`, the Worker accepts `DEV_ACCESS_EMAIL` (or an optional `x-dev-user` header matching a configured user in `WORKFLARE_CONFIG` for multi-user testing). If `CF_ACCESS_AUD` is set, the dev bypass is unconditionally disabled.

### 3.2 `WORKFLARE_CONFIG` Contract & Roles
`WORKFLARE_CONFIG` maps human identities to accounts with three granular roles:

| Role | Read Mail / Contacts / Calendar | Star / Mark Read / Move / Archive | Compose / Reply / Edit DAV | Permanent Delete |
|---|---|---|---|---|
| `viewer` | ✅ | ❌ | ❌ | ❌ |
| `member` | ✅ | ✅ | ✅ | ❌ |
| `admin` | ✅ | ✅ | ✅ | ✅ |

When sending an email from a shared account (e.g. `hello@example.com`), the `AccountDO` records `sent_by_user` (the Zero Trust human email) in its local SQLite metadata so teammates can see *who* replied without leaking internal identities in external SMTP headers (unless configured in the sender's display name).

---

## 4. `AccountDO` Storage & Protocol Engine

Each `AccountDO` instance (`env.ACCOUNT_DO.idFromName(accountEmail)`) owns an isolated SQLite database:

### 4.1 Phase 1 Tables (Mail)
- `folders`: `path TEXT PRIMARY KEY`, `name TEXT`, `special_use TEXT`, `uid_validity INTEGER`, `uid_next INTEGER`, `total_messages INTEGER`, `unread_messages INTEGER`, `updated_at INTEGER`
- `messages`: `folder TEXT`, `uid INTEGER`, `message_id TEXT`, `thread_id TEXT`, `subject TEXT`, `from_address TEXT`, `from_name TEXT`, `to_json TEXT`, `cc_json TEXT`, `date INTEGER`, `snippet TEXT`, `flags_json TEXT`, `has_attachments INTEGER`, `size INTEGER`, `in_reply_to TEXT`, `references_json TEXT`, `sent_by_user TEXT`, `PRIMARY KEY (folder, uid)`
- `message_bodies`: `folder TEXT`, `uid INTEGER`, `html TEXT`, `text_content TEXT`, `attachments_json TEXT`, `cached_at INTEGER`, `PRIMARY KEY (folder, uid)`
- `messages_fts`: SQLite `FTS5` virtual table indexing `subject`, `from_name`, `from_address`, `to_text`, `snippet`, and `body_text` for instant sub-10ms search.

### 4.2 Warm IMAP Connection Pooling (`ImapFlow`)
- Opening a fresh TLS + IMAP handshake per click adds 400–800ms latency and risks tripping Migadu's connection rate limits.
- `AccountDO` maintains a single `ImapFlow` instance in memory using `createSocketsTransport(connect)` from `cloudflare:sockets` (or standard TCP in plain local dev), guarded by an async mutex so concurrent requests from multiple users sharing `hello@example.com` execute sequentially over one connection.
- An idle timer cleanly logs out and closes the socket after 45 seconds of inactivity so Durable Object memory can hibernate cleanly.

### 4.3 Outbound SMTP (`cloudflare:sockets`)
- Connects to `smtp.migadu.com:465` (`secureTransport: "on"` implicit TLS) or local Submission port `:3587` (`plain`/`STARTTLS`), authenticates via `AUTH PLAIN`, transmits a standards-compliant RFC 5322 MIME message (multipart/alternative + base64 attachments, proper `Message-ID`, `In-Reply-To`, and `References`), and appends the sent message to the IMAP `Sent` folder if the provider does not auto-copy on submission.

### 4.4 Phase 2 & Phase 3 Tables (CardDAV & CalDAV — Planned)
- **Phase 2 (Contacts via CardDAV `https://cdav.migadu.com`)**: `address_books` (`url`, `ctag`, `display_name`) + `contacts` (`uid`, `href`, `etag`, `full_name`, `emails_json`, `phones_json`, `org`, `vcard_raw`), feeding instant recipient autocomplete in the Mail composer and a full Contacts directory UI.
- **Phase 3 (Calendar via CalDAV `https://cdav.migadu.com`)**: `calendars` (`url`, `ctag`, `color`, `display_name`) + `calendar_events` (`uid`, `href`, `etag`, `summary`, `starts_at`, `ends_at`, `rrule`, `location`, `attendees_json`, `ics_raw`), enabling month/week/day views and one-click `.ics` invitation RSVP inside Mail.

---

## 5. HTML Sanitization & Tracking Protection

1. Parsed HTML bodies from `postal-mime` are sanitized client-side with `DOMPurify` (forbidding `<script>`, `<object>`, `<embed>`, `<form>`, inline event handlers, and `javascript:` URIs).
2. By default, external `http://` and `https://` image `src` attributes and CSS `url(...)` references are stripped and flagged (`blockedRemoteImages > 0`), displaying a banner allowing the user to load remote images for that specific message on demand.
3. Sanitized HTML is rendered inside `<iframe sandbox="">` (with `srcDoc`) styled to match the active light/dark theme and auto-sized cleanly without scripts.
