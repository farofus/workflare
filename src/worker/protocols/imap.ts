import type {Readable} from 'node:stream'

import {createSocketsTransport, ImapFlow, type ListTreeResponse, type MessageStructureObject, type SocketsConnect} from 'imapflow'
import PostalMime from 'postal-mime'

import type {EndpointConfig} from '@/shared/config'
import {createLogger} from '@/shared/logger'
import {err, ok, type Result} from '@/shared/result'
import type {AttachmentMeta, FolderSummary, MailAddress, MutateMessageInput} from '@/shared/types'
import {computeThreadId, extractTextSnippet} from '@/worker/protocols/mime'

const log = createLogger('imap')
const IDLE_CLOSE_MS = 45_000

export interface SyncedMessageRecord {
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
}

export interface ParsedBodyPayload {
  html?: string
  textContent?: string
  snippet: string
  attachments: AttachmentMeta[]
}

export interface DownloadedAttachment {
  filename: string
  mimeType: string
  content: Uint8Array
}

let cachedSocketsConnect: SocketsConnect | null | undefined

async function getCloudflareSocketsConnect(): Promise<SocketsConnect | undefined> {
  if (cachedSocketsConnect !== undefined) {
    return cachedSocketsConnect ?? undefined
  }
  try {
    const mod = (await import('cloudflare:sockets')) as {connect?: SocketsConnect}
    cachedSocketsConnect = mod.connect ?? null
    return mod.connect
  } catch {
    cachedSocketsConnect = null
    return undefined
  }
}

function detectSpecialUse(specialUseFlag: string | undefined, path: string): FolderSummary['specialUse'] {
  const flag = (specialUseFlag ?? '').toLowerCase()
  const lower = path.toLowerCase()
  if (flag === '\\inbox' || lower === 'inbox') return 'inbox'
  if (flag === '\\sent' || lower === 'sent' || lower.endsWith('/sent') || lower === 'sent messages') return 'sent'
  if (flag === '\\drafts' || lower === 'drafts' || lower.endsWith('/drafts')) return 'drafts'
  if (flag === '\\trash' || flag === '\\bin' || lower === 'trash' || lower === 'deleted messages') return 'trash'
  if (flag === '\\archive' || flag === '\\all' || lower === 'archive') return 'archive'
  if (flag === '\\junk' || lower === 'junk' || lower === 'spam') return 'junk'
  return undefined
}

function structureHasAttachments(node: MessageStructureObject | undefined): boolean {
  if (!node) return false
  if (node.disposition === 'attachment') return true
  if (node.childNodes && node.childNodes.length > 0) {
    return node.childNodes.some(child => structureHasAttachments(child))
  }
  return false
}

async function readableToUint8Array(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
  }
  return new Uint8Array(Buffer.concat(chunks))
}

function mapAddresses(list: Array<{name?: string; address?: string}> | undefined): MailAddress[] {
  if (!list) return []
  const out: MailAddress[] = []
  for (const item of list) {
    if (item.address) {
      out.push(item.name ? {name: item.name, address: item.address} : {address: item.address})
    }
  }
  return out
}

export class ImapAccountClient {
  private client: ImapFlow | undefined
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private queue: Promise<void> = Promise.resolve()
  private endpoint: EndpointConfig
  private email: string
  private password: string

  constructor(endpoint: EndpointConfig, email: string, password: string) {
    this.endpoint = endpoint
    this.email = email
    this.password = password
  }

  updateCredentials(endpoint: EndpointConfig, password: string): void {
    const changed =
      this.endpoint.host !== endpoint.host || this.endpoint.port !== endpoint.port || this.endpoint.tls !== endpoint.tls || this.password !== password
    this.endpoint = endpoint
    this.password = password
    if (changed) {
      void this.close()
    }
  }

  private scheduleIdleClose(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
    }
    this.idleTimer = setTimeout(() => {
      void this.close()
    }, IDLE_CLOSE_MS)
  }

  async close(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = undefined
    }
    const current = this.client
    this.client = undefined
    if (current) {
      await current.logout().catch(() => {
        current.close()
      })
    }
  }

  private async getConnectedClient(): Promise<ImapFlow> {
    if (this.client && this.client.usable) {
      this.scheduleIdleClose()
      return this.client
    }
    if (this.client) {
      this.client.close()
      this.client = undefined
    }

    const cfConnect = await getCloudflareSocketsConnect()
    const instance = new ImapFlow({
      host: this.endpoint.host,
      port: this.endpoint.port,
      secure: this.endpoint.tls,
      doSTARTTLS: this.endpoint.tls ? undefined : false,
      auth: {
        user: this.email,
        pass: this.password,
      },
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      ...(cfConnect ? {transport: createSocketsTransport(cfConnect)} : {}),
    })

    instance.on('error', cause => {
      log.warn('ImapFlow background socket error', {account: this.email, error: cause})
      this.client = undefined
    })

    await instance.connect()
    this.client = instance
    this.scheduleIdleClose()
    return instance
  }

  private async runExclusive<T>(fn: (client: ImapFlow) => Promise<T>): Promise<Result<T>> {
    let release!: () => void
    const prev = this.queue
    this.queue = new Promise<void>(resolve => {
      release = resolve
    })

    await prev
    try {
      const client = await this.getConnectedClient()
      const data = await fn(client)
      this.scheduleIdleClose()
      return ok(data)
    } catch (cause) {
      log.error('IMAP operation failed', {account: this.email, error: cause})
      await this.close()
      return err('IMAP_ERROR', cause instanceof Error ? cause.message : 'IMAP command failed')
    } finally {
      release()
    }
  }

  async syncFolders(): Promise<Result<FolderSummary[]>> {
    return this.runExclusive(async client => {
      const list = await client.list({
        statusQuery: {
          messages: true,
          unseen: true,
        },
      })
      const now = Date.now()
      return list
        .filter(item => !item.flags.has('\\Noselect'))
        .map(item => {
          const specialUse = detectSpecialUse(item.specialUse, item.path)
          return {
            path: item.path,
            name: item.name || item.path,
            ...(specialUse ? {specialUse} : {}),
            totalMessages: item.status?.messages ?? 0,
            unreadMessages: item.status?.unseen ?? 0,
            updatedAt: now,
          }
        })
    })
  }

  async syncFolderMessages(
    folderPath: string,
    limit = 75,
  ): Promise<Result<{messages: SyncedMessageRecord[]; windowUids: number[]; totalMessages: number; unreadMessages: number}>> {
    return this.runExclusive(async client => {
      const lock = await client.getMailboxLock(folderPath, {readOnly: true})
      try {
        const mb = client.mailbox
        const total = mb && typeof mb === 'object' ? mb.exists : 0
        if (total === 0) {
          return {messages: [], windowUids: [], totalMessages: 0, unreadMessages: 0}
        }

        const startSeq = Math.max(1, total - limit + 1)
        const records: SyncedMessageRecord[] = []
        const windowUids: number[] = []

        for await (const msg of client.fetch(`${startSeq}:*`, {
          uid: true,
          flags: true,
          envelope: true,
          size: true,
          bodyStructure: true,
          headers: ['references'],
        })) {
          const env = msg.envelope
          const subject = env?.subject?.trim() || '(no subject)'
          const messageId = env?.messageId?.trim() || `uid:${folderPath}:${msg.uid}`
          const inReplyTo = env?.inReplyTo?.trim() || undefined
          const rawHeaderText = msg.headers ? Buffer.from(msg.headers).toString('utf8') : ''
          const refMatches = rawHeaderText.match(/<[^>]+>/g) ?? []
          const fromList = mapAddresses(env?.from)
          const from: MailAddress = fromList[0] ?? {address: 'unknown@unknown'}
          const flags = msg.flags ?? new Set<string>()

          windowUids.push(msg.uid)
          records.push({
            folder: folderPath,
            uid: msg.uid,
            messageId,
            threadId: computeThreadId(messageId, inReplyTo, refMatches, subject),
            subject,
            from,
            to: mapAddresses(env?.to),
            cc: mapAddresses(env?.cc),
            date: env?.date instanceof Date ? env.date.getTime() : Date.now(),
            snippet: '',
            seen: flags.has('\\Seen'),
            flagged: flags.has('\\Flagged'),
            answered: flags.has('\\Answered'),
            hasAttachments: structureHasAttachments(msg.bodyStructure),
            size: msg.size ?? 0,
            ...(inReplyTo ? {inReplyTo} : {}),
            references: refMatches,
          })
        }

        const unseenCount = records.filter(r => !r.seen).length
        return {
          messages: records,
          windowUids,
          totalMessages: total,
          unreadMessages: unseenCount,
        }
      } finally {
        lock.release()
      }
    })
  }

  async downloadParsedMessage(folderPath: string, uid: number): Promise<Result<ParsedBodyPayload>> {
    return this.runExclusive(async client => {
      const lock = await client.getMailboxLock(folderPath, {readOnly: true})
      try {
        const dl = await client.download(String(uid), undefined, {uid: true})
        if (!dl || !('content' in dl) || !dl.content) {
          throw new Error(`Message UID ${uid} not found in ${folderPath}`)
        }
        const rawBytes = await readableToUint8Array(dl.content)
        const parsed = await PostalMime.parse(rawBytes)

        const attachments: AttachmentMeta[] = (parsed.attachments ?? []).map((att, index) => ({
          index,
          filename: att.filename || `attachment-${index + 1}`,
          mimeType: att.mimeType || 'application/octet-stream',
          size: typeof att.content === 'string' ? att.content.length : att.content.byteLength,
          ...(att.contentId ? {contentId: att.contentId} : {}),
          ...(att.disposition ? {disposition: att.disposition} : {}),
        }))

        const html = parsed.html || undefined
        const textContent = parsed.text || undefined
        const snippet = extractTextSnippet(textContent, html)

        return {
          ...(html ? {html} : {}),
          ...(textContent ? {textContent} : {}),
          snippet,
          attachments,
        }
      } finally {
        lock.release()
      }
    })
  }

  async downloadAttachment(folderPath: string, uid: number, attachmentIndex: number): Promise<Result<DownloadedAttachment>> {
    return this.runExclusive(async client => {
      const lock = await client.getMailboxLock(folderPath, {readOnly: true})
      try {
        const dl = await client.download(String(uid), undefined, {uid: true})
        if (!dl || !('content' in dl) || !dl.content) {
          throw new Error(`Message UID ${uid} not found`)
        }
        const rawBytes = await readableToUint8Array(dl.content)
        const parsed = await PostalMime.parse(rawBytes)
        const att = parsed.attachments?.[attachmentIndex]
        if (!att) {
          throw new Error(`Attachment #${attachmentIndex} not found`)
        }
        const content = typeof att.content === 'string' ? new Uint8Array(Buffer.from(att.content, 'utf8')) : new Uint8Array(att.content)

        return {
          filename: att.filename || `attachment-${attachmentIndex + 1}`,
          mimeType: att.mimeType || 'application/octet-stream',
          content,
        }
      } finally {
        lock.release()
      }
    })
  }

  async mutateMessages(input: MutateMessageInput, knownFolders: FolderSummary[]): Promise<Result<{targetFolder?: string}>> {
    return this.runExclusive(async client => {
      const uidRange = input.uids.join(',')

      const ensureSpecialFolder = async (kind: 'archive' | 'trash', fallbackName: string): Promise<string> => {
        const existing = knownFolders.find(f => f.specialUse === kind)
        if (existing) {
          return existing.path
        }
        await client.mailboxCreate(fallbackName).catch(() => undefined)
        return fallbackName
      }

      const lock = await client.getMailboxLock(input.folder)
      try {
        switch (input.action) {
          case 'markRead':
            await client.messageFlagsAdd(uidRange, ['\\Seen'], {uid: true})
            return {}
          case 'markUnread':
            await client.messageFlagsRemove(uidRange, ['\\Seen'], {uid: true})
            return {}
          case 'star':
            await client.messageFlagsAdd(uidRange, ['\\Flagged'], {uid: true})
            return {}
          case 'unstar':
            await client.messageFlagsRemove(uidRange, ['\\Flagged'], {uid: true})
            return {}
          case 'archive': {
            const archiveFolder = await ensureSpecialFolder('archive', 'Archive')
            if (archiveFolder !== input.folder) {
              await client.messageMove(uidRange, archiveFolder, {uid: true})
            }
            return {targetFolder: archiveFolder}
          }
          case 'trash': {
            const trashFolder = await ensureSpecialFolder('trash', 'Trash')
            if (trashFolder === input.folder) {
              await client.messageDelete(uidRange, {uid: true})
              return {}
            }
            await client.messageMove(uidRange, trashFolder, {uid: true})
            return {targetFolder: trashFolder}
          }
          case 'move': {
            if (!input.destinationFolder) {
              throw new Error('destinationFolder is required for move action')
            }
            if (input.destinationFolder !== input.folder) {
              await client.messageMove(uidRange, input.destinationFolder, {uid: true})
            }
            return {targetFolder: input.destinationFolder}
          }
          case 'deletePermanent':
            await client.messageDelete(uidRange, {uid: true})
            return {}
        }
      } finally {
        lock.release()
      }
    })
  }

  async appendSentMail(knownFolders: FolderSummary[], rawMime: string): Promise<Result<{folder: string}>> {
    return this.runExclusive(async client => {
      let sentFolder = knownFolders.find(f => f.specialUse === 'sent')?.path
      if (!sentFolder) {
        sentFolder = 'Sent'
        await client.mailboxCreate(sentFolder).catch(() => undefined)
      }
      await client.append(sentFolder, Buffer.from(rawMime, 'utf8'), ['\\Seen'])
      return {folder: sentFolder}
    })
  }
}

export type {ListTreeResponse}
