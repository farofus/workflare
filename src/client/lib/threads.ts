import type {MailAddress, MessageSummary} from '@/shared/types'

export interface MailThread {
  id: string
  subject: string
  messages: MessageSummary[] // Chronological: oldest -> newest
  latestMessage: MessageSummary
  participants: MailAddress[]
  unreadCount: number
  isStarred: boolean
  hasAttachments: boolean
  accountEmail: string
  accountName: string
  accountColor: string
  allUidsByFolder: Map<string, number[]>
  sentByUsers: string[]
}

export interface ParsedSearchQuery {
  ftsQuery: string
  unreadOnly?: boolean
  starredOnly?: boolean
  hasAttachment?: boolean
  fromFilter?: string
  toFilter?: string
}

export function parseSearchOperators(raw: string): ParsedSearchQuery {
  const tokens = raw.trim().split(/\s+/).filter(Boolean)
  const freeWords: string[] = []
  let unreadOnly: boolean | undefined
  let starredOnly: boolean | undefined
  let hasAttachment: boolean | undefined
  let fromFilter: string | undefined
  let toFilter: string | undefined

  for (const token of tokens) {
    const lower = token.toLowerCase()
    if (lower === 'is:unread') {
      unreadOnly = true
    } else if (lower === 'is:read') {
      unreadOnly = false
    } else if (lower === 'is:starred' || lower === 'is:pinned') {
      starredOnly = true
    } else if (lower === 'has:attachment' || lower === 'has:attachments') {
      hasAttachment = true
    } else if (lower.startsWith('from:') && lower.length > 5) {
      fromFilter = lower.slice(5)
    } else if (lower.startsWith('to:') && lower.length > 3) {
      toFilter = lower.slice(3)
    } else {
      freeWords.push(token)
    }
  }

  return {
    ftsQuery: freeWords.join(' '),
    ...(unreadOnly !== undefined ? {unreadOnly} : {}),
    ...(starredOnly !== undefined ? {starredOnly} : {}),
    ...(hasAttachment !== undefined ? {hasAttachment} : {}),
    ...(fromFilter ? {fromFilter} : {}),
    ...(toFilter ? {toFilter} : {}),
  }
}

export function groupMessagesIntoThreads(messages: MessageSummary[], filter?: ParsedSearchQuery): MailThread[] {
  const filtered = filter
    ? messages.filter(msg => {
        if (filter.unreadOnly === true && msg.seen) return false
        if (filter.unreadOnly === false && !msg.seen) return false
        if (filter.starredOnly && !msg.flagged) return false
        if (filter.hasAttachment && !msg.hasAttachments) return false
        if (filter.fromFilter) {
          const hay = `${msg.from.name ?? ''} ${msg.from.address}`.toLowerCase()
          if (!hay.includes(filter.fromFilter)) return false
        }
        if (filter.toFilter) {
          const hay = [...msg.to, ...msg.cc]
            .map(a => `${a.name ?? ''} ${a.address}`)
            .join(' ')
            .toLowerCase()
          if (!hay.includes(filter.toFilter)) return false
        }
        return true
      })
    : messages

  const groups = new Map<string, MessageSummary[]>()
  for (const msg of filtered) {
    const key = `${msg.accountEmail}::${msg.threadId}`
    const bucket = groups.get(key)
    if (bucket) {
      bucket.push(msg)
    } else {
      groups.set(key, [msg])
    }
  }

  const threads: MailThread[] = []
  for (const [key, list] of groups.entries()) {
    const chronological = [...list].sort((a, b) => a.date - b.date)
    const latest = chronological[chronological.length - 1]
    if (!latest) continue

    const seenParticipants = new Set<string>()
    const participants: MailAddress[] = []
    const allUidsByFolder = new Map<string, number[]>()
    const sentBySet = new Set<string>()

    for (const m of chronological) {
      const addrKey = m.from.address.toLowerCase()
      if (!seenParticipants.has(addrKey)) {
        seenParticipants.add(addrKey)
        participants.push(m.from)
      }
      const folderUids = allUidsByFolder.get(m.folder) ?? []
      folderUids.push(m.uid)
      allUidsByFolder.set(m.folder, folderUids)
      if (m.sentByUser) {
        sentBySet.add(m.sentByUser)
      }
    }

    threads.push({
      id: key,
      subject: latest.subject,
      messages: chronological,
      latestMessage: latest,
      participants,
      unreadCount: chronological.filter(m => !m.seen).length,
      isStarred: chronological.some(m => m.flagged),
      hasAttachments: chronological.some(m => m.hasAttachments),
      accountEmail: latest.accountEmail,
      accountName: latest.accountName,
      accountColor: latest.accountColor,
      allUidsByFolder,
      sentByUsers: [...sentBySet],
    })
  }

  return threads.sort((a, b) => b.latestMessage.date - a.latestMessage.date)
}

export interface SmartInboxBuckets {
  pinned: MailThread[]
  unread: MailThread[]
  seen: MailThread[]
}

export function bucketSmartInbox(threads: MailThread[]): SmartInboxBuckets {
  const pinned: MailThread[] = []
  const unread: MailThread[] = []
  const seen: MailThread[] = []

  for (const t of threads) {
    if (t.isStarred) {
      pinned.push(t)
    } else if (t.unreadCount > 0) {
      unread.push(t)
    } else {
      seen.push(t)
    }
  }

  return {pinned, unread, seen}
}

const AVATAR_PALETTE = ['#e06d53', '#3b82f6', '#10b981', '#8b5cf6', '#ec4899', '#f59e0b', '#06b6d4', '#6366f1']

export function avatarColorForEmail(email: string): string {
  let hash = 0
  const clean = email.toLowerCase()
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) | 0
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length] ?? '#3b82f6'
}

export function initialsForAddress(addr: MailAddress): string {
  const source = (addr.name || addr.address).trim()
  const parts = source.split(/[\s._@-]+/).filter(Boolean)
  if (parts.length >= 2 && parts[0]?.[0] && parts[1]?.[0]) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
}
