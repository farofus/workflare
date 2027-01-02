# One Workflare installation: who gets in (Cloudflare Access), where it is
# served (custom domain) and what the Worker needs to know (its secrets).
#
# The module does not publish the Worker: `workflare deploy` does, and it reads
# the `secrets` output. The Worker has to exist before the custom domain can
# point at it, so the first deploy comes before the first apply of this module.

# The Zero Trust organization belongs to the account; only its sign-in domain
# is read here.
data "cloudflare_zero_trust_organization" "this" {
  account_id = var.account_id
}

resource "cloudflare_zero_trust_access_policy" "users" {
  account_id       = var.account_id
  name             = coalesce(var.access_policy_name, "${var.worker_name}-allowed-users")
  decision         = "allow"
  session_duration = var.session_duration

  include = [
    for email in sort(keys(var.users)) : {
      email = { email = email }
    }
  ]
}

resource "cloudflare_zero_trust_access_application" "this" {
  account_id = var.account_id
  name       = coalesce(var.access_application_name, var.worker_name)
  domain     = var.hostname
  type       = "self_hosted"

  session_duration           = var.session_duration
  auto_redirect_to_identity  = false
  enable_binding_cookie      = true
  http_only_cookie_attribute = true
  same_site_cookie_attribute = "lax"
  skip_interstitial          = true

  policies = [{
    id         = cloudflare_zero_trust_access_policy.users.id
    precedence = 1
  }]
}

resource "cloudflare_workers_custom_domain" "this" {
  account_id = var.account_id
  zone_id    = var.zone_id
  hostname   = var.hostname
  service    = var.worker_name
}

locals {
  config = merge(
    var.default_locale == null ? {} : { defaultLocale = var.default_locale },
    {
      servers = {
        for name, server in var.servers : name => merge(
          { imap = server.imap, smtp = server.smtp },
          server.dav == null ? {} : { dav = server.dav },
        )
      }
      accounts = {
        for email, account in var.accounts : email => {
          server      = account.server
          password    = account.password
          displayName = account.display_name
          color       = account.color
          identities = [
            for identity in account.identities : {
              email       = identity.email
              displayName = identity.display_name
            }
          ]
        }
      }
      users = var.users
    },
  )
}
