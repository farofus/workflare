import {z} from 'zod'

import type {InboxMode} from '@/client/components/mail/AccountSidebar'
import type {ReadingLayout} from '@/client/components/mail/MessageListPane'
import type {AccessibleAccountSummary} from '@/shared/config'

function parseBooleanSearchParam(val: boolean | string | undefined): boolean {
  if (typeof val === 'boolean') return val
  if (typeof val === 'string') return val === 'true' || val === '1'
  return false
}

export const MailSearchSchema = z.object({
  account: z.string().min(1).default('all').catch('all'),
  folder: z.string().min(1).default('INBOX').catch('INBOX'),
  starred: z.union([z.boolean(), z.string()]).optional().transform(parseBooleanSearchParam).catch(false),
  unread: z.union([z.boolean(), z.string()]).optional().transform(parseBooleanSearchParam).catch(false),
  q: z.string().default('').catch(''),
  thread: z.string().min(1).optional().catch(undefined),
  mode: z.enum(['smart', 'classic']).default('smart').catch('smart'),
  layout: z.enum(['split', 'list']).default('split').catch('split'),
})

export type MailSearch = z.output<typeof MailSearchSchema>

export const DEFAULT_MAIL_SEARCH: Required<Omit<MailSearch, 'thread'>> = {
  account: 'all',
  folder: 'INBOX',
  starred: false,
  unread: false,
  q: '',
  mode: 'smart' satisfies InboxMode,
  layout: 'split' satisfies ReadingLayout,
}

export function parseMailSearch(raw: Record<string, unknown>): MailSearch {
  return MailSearchSchema.parse(raw)
}

export const ModuleSearchSchema = z.object({
  account: z.string().min(1).default('all').catch('all'),
})

export type ModuleSearch = z.output<typeof ModuleSearchSchema>

export const DEFAULT_MODULE_SEARCH: ModuleSearch = {
  account: 'all',
}

export function parseModuleSearch(raw: Record<string, unknown>): ModuleSearch {
  return ModuleSearchSchema.parse(raw)
}

export function resolveActiveAccount(accounts: AccessibleAccountSummary[], requestedAccount: string): string {
  if (accounts.length === 0) return 'all'
  if (accounts.length === 1 && requestedAccount === 'all' && accounts[0]) {
    return accounts[0].email
  }
  if (requestedAccount !== 'all' && !accounts.some(acc => acc.email === requestedAccount)) {
    return accounts.length > 1 ? 'all' : (accounts[0]?.email ?? 'all')
  }
  return requestedAccount
}
