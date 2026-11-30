locals {
  allowed_user_emails = sort(distinct(keys(var.users)))

  servers = merge(
    {
      migadu = {
        imap = {
          host = "imap.migadu.com"
          port = 993
          tls  = true
        }
        smtp = {
          host = "smtp.migadu.com"
          port = 465
          tls  = true
        }
        dav = {
          url = "https://cdav.migadu.com"
        }
      }
    },
    var.extra_servers,
  )

  resolved_passwords = {
    for email, account in var.accounts :
    email => var.manage_migadu_mailboxes ? random_password.mailbox[email].result : var.external_mailbox_passwords[email]
  }

  workflare_config_json = jsonencode({
    servers = local.servers
    accounts = {
      for email, account in var.accounts : email => {
        server      = account.server
        password    = local.resolved_passwords[email]
        displayName = account.display_name
        color       = account.color
        identities = [
          for id in account.identities : {
            email       = "${id.local_part}@${account.domain_name}"
            displayName = id.display_name
          }
        ]
      }
    }
    users = var.users
  })
}
