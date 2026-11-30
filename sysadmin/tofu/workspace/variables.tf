variable "cloudflare_account_id" {
  description = "Cloudflare Account ID where the Workflare Worker and Zero Trust Access live."
  type        = string
}

variable "cloudflare_zone_id" {
  description = "Cloudflare Zone ID for the custom domain hosting Workflare."
  type        = string
}

variable "domain" {
  description = "Full hostname where Workflare is exposed (e.g. mail.example.com)."
  type        = string
}

variable "cloudflare_team_domain" {
  description = "Cloudflare Zero Trust team domain (e.g. yourteam.cloudflareaccess.com)."
  type        = string
}

variable "worker_script_name" {
  description = "Cloudflare Worker script name."
  type        = string
  default     = "workflare"
}

variable "session_duration" {
  description = "Cloudflare Access session duration."
  type        = string
  default     = "24h"
}

variable "manage_migadu_mailboxes" {
  description = "When true, OpenTofu provisions Migadu mailboxes + random passwords directly. Set false if mailboxes are managed in another Tofu stack and passed via external_mailbox_passwords."
  type        = bool
  default     = false
}

variable "accounts" {
  description = "Mail/DAV accounts exposed in Workflare, keyed by full email address."
  type = map(object({
    domain_name  = string
    local_part   = string
    display_name = string
    color        = optional(string, "#e06d53")
    server       = optional(string, "migadu")
    identities = optional(list(object({
      local_part   = string
      display_name = string
    })), [])
  }))
  default = {}
}

variable "external_mailbox_passwords" {
  description = "[Tofu] Existing mailbox passwords keyed by full email address when manage_migadu_mailboxes = false."
  type        = map(string)
  default     = {}
  sensitive   = true
}

variable "users" {
  description = "N:N access matrix mapping Zero Trust user email => map of (account_email => role: admin | member | viewer)."
  type        = map(map(string))
  default     = {}

  validation {
    condition = alltrue(flatten([
      for _, grants in var.users : [
        for _, role in grants : contains(["admin", "member", "viewer"], role)
      ]
    ]))
    error_message = "Every user grant role must be one of: admin, member, viewer."
  }
}

variable "extra_servers" {
  description = "Optional custom IMAP/SMTP/DAV server presets beyond the built-in migadu preset."
  type = map(object({
    imap = object({
      host = string
      port = number
      tls  = bool
    })
    smtp = object({
      host = string
      port = number
      tls  = bool
    })
    dav = optional(object({
      url = string
    }))
  }))
  default = {}
}
