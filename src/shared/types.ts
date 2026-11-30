import {z} from 'zod'

import type {AccessibleAccountSummary, AccountRole, SupportedLocale} from '@/shared/config'

export interface MailAddress {
  name?: string
  address: string
}

export interface FolderSummary {
  path: string
  name: string
  specialUse?: 'inbox' | 'sent' | 'drafts' | 'trash' | 'archive' | 'junk'
  totalMessages: number
  unreadMessages: number
  updatedAt: number
}

export interface AttachmentMeta {
  index: number
  filename: string
  mimeType: string
  size: number
  contentId?: string
  disposition?: string
}

export interface MessageSummary {
  accountEmail: string
  accountColor: string
  accountName: string
  folder: string
  uid: number
  messageId: string
  threadId: string
  subject: string
  from: MailAddress
  to: MailAddress[]
  cc: MailAddress[]
  date: number
  snippet: string
  seen: boolean
  flagged: boolean
  answered: boolean
  hasAttachments: boolean
  size: number
  inReplyTo?: string
  references: string[]
  sentByUser?: string
}

export interface MessageDetail extends MessageSummary {
  html?: string
  textContent?: string
  attachments: AttachmentMeta[]
}

export interface SessionInfo {
  userEmail: string
  authMode: 'cloudflare-access' | 'dev-bypass'
  defaultLocale?: SupportedLocale
  devSwitchableUsers?: string[]
  accounts: AccessibleAccountSummary[]
}

export interface AccountFoldersResponse {
  accountEmail: string
  role: AccountRole
  folders: FolderSummary[]
  lastSyncedAt?: number
}

export interface MessagesListResponse {
  messages: MessageSummary[]
  syncedAt: number
}

export const MessageListQuerySchema = z.object({
  account: z.string().default('all'),
  folder: z.string().default('INBOX'),
  q: z.string().trim().max(256).optional(),
  starredOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform(v => v === 'true'),
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform(v => v === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(100),
})
export type MessageListQuery = z.infer<typeof MessageListQuerySchema>

export const MutateMessageSchema = z.object({
  action: z.enum(['markRead', 'markUnread', 'star', 'unstar', 'archive', 'trash', 'move', 'deletePermanent']),
  folder: z.string().min(1),
  uids: z.array(z.number().int().positive()).min(1).max(100),
  destinationFolder: z.string().min(1).optional(),
})
export type MutateMessageInput = z.infer<typeof MutateMessageSchema>

export const OutboundAttachmentSchema = z.object({
  filename: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(128),
  base64Content: z.string().min(1),
})
export type OutboundAttachment = z.infer<typeof OutboundAttachmentSchema>

export const SendMailSchema = z.object({
  accountEmail: z.email(),
  fromEmail: z.email().optional(),
  to: z.array(z.email()).min(1).max(50),
  cc: z.array(z.email()).max(50).default([]),
  bcc: z.array(z.email()).max(50).default([]),
  subject: z.string().trim().max(998).default('(no subject)'),
  textBody: z.string().max(500_000),
  htmlBody: z.string().max(1_000_000).optional(),
  inReplyTo: z.string().max(512).optional(),
  references: z.array(z.string().max(512)).max(50).default([]),
  attachments: z.array(OutboundAttachmentSchema).max(10).default([]),
})
export type SendMailInput = z.infer<typeof SendMailSchema>

export type RealtimeEvent =
  | {type: 'connected'; accountEmail: string; ts: number}
  | {type: 'mailbox_synced'; accountEmail: string; folder: string; ts: number}
  | {type: 'messages_mutated'; accountEmail: string; folder: string; action: string; uids: number[]; actor: string; ts: number}
  | {type: 'message_sent'; accountEmail: string; subject: string; actor: string; ts: number}
  | {type: 'contacts_updated'; accountEmail: string; ts: number}
  | {type: 'calendar_updated'; accountEmail: string; ts: number}

export * from '@/shared/dav-types'
