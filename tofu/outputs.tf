output "url" {
  description = "Address of the installation, behind Cloudflare Access."
  value       = "https://${var.hostname}"
}

output "access_aud" {
  description = "Audience tag of the Access application, which the Worker checks on every request."
  value       = cloudflare_zero_trust_access_application.this.aud
}

output "secrets" {
  description = "The Worker secrets, in the shape `workflare deploy --secrets-file` reads. Holds the mailbox passwords: store it in a secret manager, never in a file in the repository."
  sensitive   = true
  value = {
    CF_ACCESS_TEAM_DOMAIN = data.cloudflare_zero_trust_organization.this.auth_domain
    CF_ACCESS_AUD         = cloudflare_zero_trust_access_application.this.aud
    WORKFLARE_CONFIG      = jsonencode(local.config)
  }
}
