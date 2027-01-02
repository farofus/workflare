# A complete installation with one shared mailbox and two people.
# State stays local here; a real installation keeps it in a remote backend.

terraform {
  required_version = "~> 1"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.22"
    }
  }
}

# Reads CLOUDFLARE_API_TOKEN from the environment.
provider "cloudflare" {}

variable "support_mailbox_password" {
  description = "Password of support@example.com at the mail provider."
  type        = string
  sensitive   = true
}

module "workflare" {
  source = "../.."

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

output "url" {
  value = module.workflare.url
}

# tofu output -json secrets > secrets.json
# workflare deploy --project workflare.json --secrets-file secrets.json
output "secrets" {
  value     = module.workflare.secrets
  sensitive = true
}
