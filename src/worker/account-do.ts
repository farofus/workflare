import {DurableObject} from 'cloudflare:workers'

import {parseWorkflareConfig, type AccountConfig, type ServerConfig} from '@/shared/config'
import {createLogger} from '@/shared/logger'
import {err, statusForError, type AppError} from '@/shared/result'
import type {MutateMessageInput, RealtimeEvent, SendMailInput} from '@/shared/types'
import {handleDavRequest} from '@/worker/dav-do-handlers'
import {DavStorage} from '@/worker/dav-storage'
import type {WorkerEnv} from '@/worker/env'
import {ImapAccountClient} from '@/worker/protocols/imap'
import {buildMimeMessage} from '@/worker/protocols/mime'
import {sendSmtpMail} from '@/worker/protocols/smtp'
import {AccountStorage} from '@/worker/storage'

const log = createLogger('account-do')
const SYNC_STALE_MS = 25_000

export class AccountDO extends DurableObject<WorkerEnv> {
  private readonly store: AccountStorage
  private readonly davStore: DavStorage
  private imapClient: ImapAccountClient | undefined
  private accountEmail: string | undefined
  private lastFolderSync = 0
  private lastContactsSync = 0
  private lastCalendarSync = 0
  private readonly lastMessagesSync = new Map<string, number>()

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env)
    this.store = new AccountStorage(ctx.storage.sql)
    this.davStore = new DavStorage(ctx.storage.sql)
  }

  private resolveSelfConfig(accountEmail: string): {account: AccountConfig; server: ServerConfig} | AppError {
    const parsed = parseWorkflareConfig(this.env.WORKFLARE_CONFIG)
    if (!parsed.ok) {
      return parsed.error
    }
    const account = parsed.data.accounts[accountEmail]
    if (!account) {
      return err('NOT_FOUND', `Account "${accountEmail}" is not configured`).error
    }
    const server = parsed.data.servers[account.server]
    if (!server) {
      return err('CONFIG_ERROR', `Server "${account.server}" missing`).error
    }
    return {account, server}
  }

  private getImap(accountEmail: string, server: ServerConfig, account: AccountConfig): ImapAccountClient {
    this.accountEmail = accountEmail
    if (!this.imapClient) {
      this.imapClient = new ImapAccountClient(server.imap, accountEmail, account.password)
    } else {
      this.imapClient.updateCredentials(server.imap, account.password)
    }
    return this.imapClient
  }

  private broadcast(event: RealtimeEvent): void {
    const payload = JSON.stringify(event)
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload)
      } catch {
        // Ignore closed sockets
      }
    }
  }

  private jsonError(error: AppError): Response {
    return Response.json({ok: false, error}, {status: statusForError(error.code)})
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const accountEmail = request.headers.get('x-account-email') ?? url.searchParams.get('accountEmail')
    const actorEmail = request.headers.get('x-actor-email') ?? 'system'

    if (!accountEmail) {
      return this.jsonError({code: 'VALIDATION_ERROR', message: 'Missing x-account-email header'})
    }

    if (url.pathname === '/ws') {
      const pair = new WebSocketPair()
      const clientSocket = pair[0]
      const serverSocket = pair[1]
      this.ctx.acceptWebSocket(serverSocket)
      serverSocket.send(
        JSON.stringify({
          type: 'connected',
          accountEmail,
          ts: Date.now(),
        } satisfies RealtimeEvent),
      )
      return new Response(null, {status: 101, webSocket: clientSocket})
    }

    const resolved = this.resolveSelfConfig(accountEmail)
    if ('code' in resolved) {
      return this.jsonError(resolved)
    }
    const {account, server} = resolved

    const davRes = await handleDavRequest(request, url, {
      accountEmail,
      account,
      server,
      davStore: this.davStore,
      lastContactsSync: this.lastContactsSync,
      setLastContactsSync: ts => {
        this.lastContactsSync = ts
      },
      lastCalendarSync: this.lastCalendarSync,
      setLastCalendarSync: ts => {
        this.lastCalendarSync = ts
      },
      broadcast: ev => this.broadcast(ev),
    })
    if (davRes) {
      return davRes
    }

    const imap = this.getImap(accountEmail, server, account)
    const meta = {
      accountEmail,
      accountName: account.displayName,
      accountColor: account.color,
    }

    if (url.pathname === '/folders' && request.method === 'GET') {
      const forceSync = url.searchParams.get('sync') === 'true'
      const cached = this.store.listFolders()
      if (forceSync || cached.length === 0 || Date.now() - this.lastFolderSync > SYNC_STALE_MS) {
        const synced = await imap.syncFolders()
        if (!synced.ok && cached.length === 0) {
          return this.jsonError(synced.error)
        }
        if (synced.ok) {
          this.store.saveFolders(synced.data)
          this.lastFolderSync = Date.now()
        }
      }
      return Response.json({
        ok: true,
        data: {
          folders: this.store.listFolders(),
          lastSyncedAt: this.lastFolderSync || undefined,
        },
      })
    }

    if (url.pathname === '/messages' && request.method === 'GET') {
      const folder = url.searchParams.get('folder') ?? 'INBOX'
      const q = url.searchParams.get('q') ?? undefined
      const starredOnly = url.searchParams.get('starredOnly') === 'true'
      const unreadOnly = url.searchParams.get('unreadOnly') === 'true'
      const limit = Number.parseInt(url.searchParams.get('limit') ?? '75', 10)
      const forceSync = url.searchParams.get('sync') === 'true'

      if (folder !== 'ALL') {
        const lastSync = this.lastMessagesSync.get(folder) ?? 0
        if (forceSync || Date.now() - lastSync > SYNC_STALE_MS) {
          const syncRes = await imap.syncFolderMessages(folder, Math.max(limit, 75))
          if (syncRes.ok) {
            this.store.saveSyncedMessages(folder, syncRes.data.messages, syncRes.data.windowUids)
            this.lastMessagesSync.set(folder, Date.now())
          } else if (lastSync === 0) {
            return this.jsonError(syncRes.error)
          }
        }
      }

      const messages = this.store.listMessages(meta, {
        folder,
        ...(q ? {q} : {}),
        starredOnly,
        unreadOnly,
        limit,
      })

      return Response.json({
        ok: true,
        data: {
          messages,
          syncedAt: this.lastMessagesSync.get(folder) ?? Date.now(),
        },
      })
    }

    if (url.pathname === '/message' && request.method === 'GET') {
      const folder = url.searchParams.get('folder') ?? 'INBOX'
      const uid = Number.parseInt(url.searchParams.get('uid') ?? '0', 10)
      const stored = this.store.getMessageDetail(meta, folder, uid)

      if (stored.detail) {
        return Response.json({ok: true, data: stored.detail})
      }

      if (!stored.summary) {
        const syncRes = await imap.syncFolderMessages(folder, 100)
        if (syncRes.ok) {
          this.store.saveSyncedMessages(folder, syncRes.data.messages, syncRes.data.windowUids)
        }
      }

      const bodyRes = await imap.downloadParsedMessage(folder, uid)
      if (!bodyRes.ok) {
        return this.jsonError(bodyRes.error)
      }

      this.store.saveParsedBody(folder, uid, bodyRes.data)
      const refreshed = this.store.getMessageDetail(meta, folder, uid)
      if (!refreshed.detail) {
        return this.jsonError({code: 'NOT_FOUND', message: `Message UID ${uid} not found in ${folder}`})
      }

      return Response.json({ok: true, data: refreshed.detail})
    }

    if (url.pathname === '/attachment' && request.method === 'GET') {
      const folder = url.searchParams.get('folder') ?? 'INBOX'
      const uid = Number.parseInt(url.searchParams.get('uid') ?? '0', 10)
      const index = Number.parseInt(url.searchParams.get('index') ?? '0', 10)

      const attRes = await imap.downloadAttachment(folder, uid, index)
      if (!attRes.ok) {
        return this.jsonError(attRes.error)
      }

      const safeFilename = attRes.data.filename.replace(/["\r\n]/g, '_')
      return new Response(attRes.data.content.slice(), {
        headers: {
          'Content-Type': attRes.data.mimeType,
          'Content-Disposition': `attachment; filename="${safeFilename}"`,
          'Cache-Control': 'private, max-age=300',
        },
      })
    }

    if (url.pathname === '/sync' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {folder?: string}
      const folder = body.folder ?? 'INBOX'

      const foldersRes = await imap.syncFolders()
      if (!foldersRes.ok) {
        return this.jsonError(foldersRes.error)
      }
      this.store.saveFolders(foldersRes.data)
      this.lastFolderSync = Date.now()

      const msgRes = await imap.syncFolderMessages(folder, 100)
      if (!msgRes.ok) {
        return this.jsonError(msgRes.error)
      }
      this.store.saveSyncedMessages(folder, msgRes.data.messages, msgRes.data.windowUids)
      this.lastMessagesSync.set(folder, Date.now())

      this.broadcast({
        type: 'mailbox_synced',
        accountEmail,
        folder,
        ts: Date.now(),
      })

      return Response.json({
        ok: true,
        data: {
          folders: this.store.listFolders(),
          syncedAt: Date.now(),
        },
      })
    }

    if (url.pathname === '/mutate' && request.method === 'POST') {
      const input = (await request.json()) as MutateMessageInput
      let folders = this.store.listFolders()
      if (folders.length === 0) {
        const syncedFolders = await imap.syncFolders()
        if (syncedFolders.ok) {
          this.store.saveFolders(syncedFolders.data)
          folders = syncedFolders.data
        }
      }

      const mutRes = await imap.mutateMessages(input, folders)
      if (!mutRes.ok) {
        return this.jsonError(mutRes.error)
      }

      switch (input.action) {
        case 'markRead':
          this.store.applyLocalFlagMutation(input.folder, input.uids, 'seen', true)
          break
        case 'markUnread':
          this.store.applyLocalFlagMutation(input.folder, input.uids, 'seen', false)
          break
        case 'star':
          this.store.applyLocalFlagMutation(input.folder, input.uids, 'flagged', true)
          break
        case 'unstar':
          this.store.applyLocalFlagMutation(input.folder, input.uids, 'flagged', false)
          break
        case 'archive':
        case 'trash':
        case 'move':
        case 'deletePermanent':
          this.store.deleteStoredUids(input.folder, input.uids)
          if (mutRes.data.targetFolder) {
            this.lastMessagesSync.delete(mutRes.data.targetFolder)
          }
          break
      }

      this.broadcast({
        type: 'messages_mutated',
        accountEmail,
        folder: input.folder,
        action: input.action,
        uids: input.uids,
        actor: actorEmail,
        ts: Date.now(),
      })

      return Response.json({ok: true, data: {updated: input.uids.length}})
    }

    if (url.pathname === '/send' && request.method === 'POST') {
      const payload = (await request.json()) as {
        input: SendMailInput
        senderEmail: string
        senderName: string
      }

      const built = buildMimeMessage({
        from: {email: payload.senderEmail, displayName: payload.senderName},
        to: payload.input.to,
        cc: payload.input.cc,
        subject: payload.input.subject,
        textBody: payload.input.textBody,
        ...(payload.input.htmlBody ? {htmlBody: payload.input.htmlBody} : {}),
        ...(payload.input.inReplyTo ? {inReplyTo: payload.input.inReplyTo} : {}),
        references: payload.input.references,
        attachments: payload.input.attachments,
      })

      const recipients = [...new Set([...payload.input.to, ...payload.input.cc, ...payload.input.bcc])]
      const smtpRes = await sendSmtpMail({
        endpoint: server.smtp,
        username: accountEmail,
        password: account.password,
        envelopeFrom: payload.senderEmail,
        recipients,
        rawMime: built.raw,
      })

      if (!smtpRes.ok) {
        return this.jsonError(smtpRes.error)
      }

      this.store.recordSentAudit(built.messageId, actorEmail)

      let folders = this.store.listFolders()
      if (folders.length === 0) {
        const synced = await imap.syncFolders()
        if (synced.ok) {
          this.store.saveFolders(synced.data)
          folders = synced.data
        }
      }

      const appendRes = await imap.appendSentMail(folders, built.raw)
      if (!appendRes.ok) {
        log.warn('Sent via SMTP, but appending to Sent IMAP folder failed', {
          account: accountEmail,
          error: appendRes.error,
        })
      } else {
        this.lastMessagesSync.delete(appendRes.data.folder)
      }

      this.broadcast({
        type: 'message_sent',
        accountEmail,
        subject: payload.input.subject,
        actor: actorEmail,
        ts: Date.now(),
      })

      return Response.json({ok: true, data: {messageId: built.messageId}})
    }

    return this.jsonError({code: 'NOT_FOUND', message: `Unknown DO path ${url.pathname}`})
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (message === 'ping') {
      ws.send(JSON.stringify({type: 'pong', ts: Date.now()}))
    }
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    ws.close(code, reason)
    if (this.ctx.getWebSockets().length === 0 && this.accountEmail) {
      log.debug('All WebSocket clients disconnected from AccountDO', {account: this.accountEmail})
    }
  }
}
