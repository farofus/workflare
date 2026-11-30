# Workflare Infrastructure (`sysadmin/`)

Declarative OpenTofu stack managing:
1. **Migadu Mailboxes & Identities** (optional via `manage_migadu_mailboxes = true`, or bring existing credentials from a central Migadu stack via `external_mailbox_passwords`).
2. **Cloudflare Zero Trust Access Application & Policy** — automatically synchronized with `keys(var.users)` so Zero Trust and Workflare's N:N ACL never drift.
3. **Cloudflare Worker Custom Domain & Write-Only Secrets** (`WORKFLARE_CONFIG`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`) via `kenchan0130/cloudflareext`.

## Commands

```bash
# Validate HCL syntax, types, and formatting (no credentials required)
mise run //sysadmin:tofu:validate

# Inspect read-only plan
mise run //sysadmin:tofu:plan prod
```

> [!WARNING]
> Never run `tofu apply` or `tofu destroy` via AI agents or automated tasks. Always review `tofu plan` manually and apply from an interactive human terminal.
