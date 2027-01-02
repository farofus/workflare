variable "account_id" {
  description = "Cloudflare account that runs the Worker and owns the Zero Trust organization."
  type        = string
}

variable "zone_id" {
  description = "Cloudflare zone of the hostname."
  type        = string
}

variable "hostname" {
  description = "Hostname where Workflare is served (e.g. mail.example.com)."
  type        = string
}

variable "worker_name" {
  description = "Name of the Worker script, the same as `name` in workflare.json."
  type        = string
  default     = "workflare"
}

variable "access_application_name" {
  description = "Name of the Cloudflare Access application. Defaults to the Worker name."
  type        = string
  default     = null
}

variable "access_policy_name" {
  description = "Name of the Cloudflare Access policy. Defaults to \"<worker_name>-allowed-users\"."
  type        = string
  default     = null
}

variable "session_duration" {
  description = "How long a Cloudflare Access session lasts."
  type        = string
  default     = "24h"
}

variable "default_locale" {
  description = "Locale of the interface for people who have not chosen one (e.g. pt-BR). Null leaves the Workflare default."
  type        = string
  default     = null
}

variable "servers" {
  description = "IMAP/SMTP/DAV servers the accounts connect to, keyed by the name the accounts refer to."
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
}

variable "accounts" {
  description = "Mailboxes exposed in Workflare, keyed by e-mail address. The password is the mailbox's own, from whatever stack creates the mailbox."
  type = map(object({
    server       = string
    password     = string
    display_name = string
    color        = optional(string, "#e06d53")
    identities = optional(list(object({
      email        = string
      display_name = string
    })), [])
  }))
  sensitive = true
}

variable "users" {
  description = "Who signs in and what each person sees: login e-mail => (account e-mail => role). These are also the only people the Access policy lets in."
  type        = map(map(string))

  validation {
    condition = alltrue(flatten([
      for grants in values(var.users) : [
        for role in values(grants) : contains(["admin", "member", "viewer"], role)
      ]
    ]))
    error_message = "Every role must be one of: admin, member, viewer."
  }
}
