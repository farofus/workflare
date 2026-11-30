resource "random_password" "mailbox" {
  for_each = var.manage_migadu_mailboxes ? var.accounts : {}

  length  = 48
  special = false
}

resource "migadu_mailbox" "account" {
  for_each = var.manage_migadu_mailboxes ? var.accounts : {}

  domain_name             = each.value.domain_name
  local_part              = each.value.local_part
  name                    = each.value.display_name
  password                = random_password.mailbox[each.key].result
  may_access_imap         = true
  may_access_pop3         = false
  may_access_manage_sieve = true
  may_send                = true
  may_receive             = true
}

locals {
  managed_identities = merge([
    for email, account in(var.manage_migadu_mailboxes ? var.accounts : {}) : {
      for id in account.identities : "${email}:${id.local_part}" => {
        mailbox_key  = email
        domain_name  = account.domain_name
        local_part   = account.local_part
        identity_key = id.local_part
        display_name = id.display_name
      }
    }
  ]...)
}

resource "migadu_identity" "alias" {
  for_each = local.managed_identities

  domain_name = each.value.domain_name
  local_part  = each.value.local_part
  identity    = each.value.identity_key
  name        = each.value.display_name
  password    = random_password.mailbox[each.value.mailbox_key].result

  depends_on = [migadu_mailbox.account]
}
