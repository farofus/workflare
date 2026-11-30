resource "cloudflare_workers_custom_domain" "workflare" {
  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = var.domain
  service    = var.worker_script_name
}

resource "cloudflareext_workers_script_secret" "workflare_config" {
  script_name     = var.worker_script_name
  name            = "WORKFLARE_CONFIG"
  text_wo         = local.workflare_config_json
  text_wo_version = substr(sha256(local.workflare_config_json), 0, 16)
}

resource "cloudflareext_workers_script_secret" "cf_access_team_domain" {
  script_name     = var.worker_script_name
  name            = "CF_ACCESS_TEAM_DOMAIN"
  text_wo         = var.cloudflare_team_domain
  text_wo_version = substr(sha256(var.cloudflare_team_domain), 0, 16)
}

resource "cloudflareext_workers_script_secret" "cf_access_aud" {
  script_name     = var.worker_script_name
  name            = "CF_ACCESS_AUD"
  text_wo         = cloudflare_zero_trust_access_application.workflare.aud
  text_wo_version = substr(sha256(cloudflare_zero_trust_access_application.workflare.aud), 0, 16)
}
