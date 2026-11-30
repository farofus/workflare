output "workflare_url" {
  description = "Public URL protected by Cloudflare Access."
  value       = "https://${var.domain}"
}

output "cf_access_aud" {
  description = "Application Audience (AUD) tag enforced by Cloudflare Access and the Worker."
  value       = cloudflare_zero_trust_access_application.workflare.aud
}
