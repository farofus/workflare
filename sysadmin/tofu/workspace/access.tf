resource "cloudflare_zero_trust_access_policy" "workflare_users" {
  account_id = var.cloudflare_account_id
  name       = "${var.worker_script_name}-allowed-users"
  decision   = "allow"

  include = [
    for email in local.allowed_user_emails : {
      email = {
        email = email
      }
    }
  ]
}

resource "cloudflare_zero_trust_access_application" "workflare" {
  account_id                = var.cloudflare_account_id
  name                      = var.worker_script_name
  domain                    = var.domain
  type                      = "self_hosted"
  session_duration          = var.session_duration
  app_launcher_visible      = true
  auto_redirect_to_identity = false

  policies = [
    {
      id         = cloudflare_zero_trust_access_policy.workflare_users.id
      precedence = 1
    }
  ]
}
