# Workflare installation module

An OpenTofu module for one Workflare installation. It creates what has to exist
around the Worker, and leaves publishing the Worker to `workflare deploy`:

- the **Cloudflare Access** application and policy, letting in exactly the
  people listed in `users`;
- the **custom domain** that points the hostname at the Worker;
- the **Worker secrets** (`CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` and
  `WORKFLARE_CONFIG`) as the sensitive `secrets` output, in the shape
  `workflare deploy --secrets-file` reads.

The module holds no state, backend or provider configuration: call it from the
repository where your infrastructure lives. Mailboxes and their passwords come
from whatever creates them (another stack, your mail provider's console).

## Usage

```hcl
module "webmail" {
  source = "github.com/farofus/workflare//tofu"

  account_id  = "0123456789abcdef0123456789abcdef"
  zone_id     = "fedcba9876543210fedcba9876543210"
  hostname    = "mail.example.com"
  worker_name = "example-webmail"

  servers = {
    main = {
      imap = { host = "imap.example.com", port = 993, tls = true }
      smtp = { host = "smtp.example.com", port = 465, tls = true }
      dav  = { url = "https://dav.example.com" }
    }
  }

  accounts = {
    "support@example.com" = {
      server       = "main"
      password     = var.support_mailbox_password
      display_name = "Support"
    }
  }

  users = {
    "alice@example.com" = { "support@example.com" = "admin" }
    "bob@example.com"   = { "support@example.com" = "viewer" }
  }
}
```

A complete root module is in [`examples/basic`](./examples/basic/main.tf).

## Order of the first installation

The custom domain can only point at a Worker that exists, so the first time:

1. Apply everything except the custom domain
   (`-exclude=module.webmail.cloudflare_workers_custom_domain.this`).
2. Store the `secrets` output in your secret manager and run
   `workflare deploy --project workflare.json --secrets-file <file>`.
3. Apply again: the plan shows only the custom domain.

After that, a change to `accounts` or `users` is an apply followed by a deploy.

## Inputs

| Name | Description |
| --- | --- |
| `account_id` | Cloudflare account that runs the Worker and owns the Zero Trust organization |
| `zone_id` | Cloudflare zone of the hostname |
| `hostname` | Hostname where Workflare is served |
| `worker_name` | Name of the Worker script, the same as `name` in `workflare.json` (default `workflare`) |
| `access_application_name` | Name of the Access application (default: the Worker name) |
| `access_policy_name` | Name of the Access policy (default `<worker_name>-allowed-users`) |
| `session_duration` | How long an Access session lasts (default `24h`) |
| `default_locale` | Interface locale for people who have not chosen one (default: Workflare's) |
| `servers` | IMAP/SMTP/DAV servers, keyed by the name the accounts refer to |
| `accounts` | Mailboxes, keyed by e-mail address: `server`, `password`, `display_name`, optional `color` and `identities` |
| `users` | Login e-mail => (account e-mail => `admin`, `member` or `viewer`) |

## Outputs

| Name | Description |
| --- | --- |
| `url` | Address of the installation |
| `access_aud` | Audience tag of the Access application |
| `secrets` | Sensitive map with the three Worker secrets. It holds the mailbox passwords: keep it in a secret manager |
