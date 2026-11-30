import type {AttachmentMeta, FolderSummary, MailAddress, MessageDetail, MessageSummary} from '@/shared/types'
import type {ParsedBodyPayload, SyncedMessageRecord} from '@/worker/protocols/imap'

interface AccountMeta {
  accountEmail: string
  accountName: string
  accountColor: string
}

export interface ListStoredMessagesOptions {
  folder: string
  q?: string
  starredOnly?: boolean
  unreadOnly?: boolean
  limit: number
}

function buildFtsMatchQuery(rawQuery: string): string | undefined {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map(token => token.replace(/["*^():]/g, '').trim())
    .filter(token => token.length > 0)

  if (tokens.length === 0) {
    return undefined
  }
  return tokens.map(t => `"${t}"*`).join(' AND ')
}

export class AccountStorage {
  private readonly sql: SqlStorage
  private initialized = false

  constructor(sql: SqlStorage) {
    this.sql = sql
  }

  ensureSchema(): void {
    if (this.initialized) {
      return
    }

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        path TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        special_use TEXT,
        total_messages INTEGER NOT NULL DEFAULT 0,
        unread_messages INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        folder TEXT NOT NULL,
        uid INTEGER NOT NULL,
        message_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        subject TEXT NOT NULL,
        from_json TEXT NOT NULL,
        to_json TEXT NOT NULL,
        cc_json TEXT NOT NULL,
        date INTEGER NOT NULL,
        snippet TEXT NOT NULL DEFAULT '',
        seen INTEGER NOT NULL DEFAULT 0,
        flagged INTEGER NOT NULL DEFAULT 0,
        answered INTEGER NOT NULL DEFAULT 0,
        has_attachments INTEGER NOT NULL DEFAULT 0,
        size INTEGER NOT NULL DEFAULT 0,
        in_reply_to TEXT,
        references_json TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (folder, uid)
      );

      CREATE INDEX IF NOT EXISTS idx_messages_folder_date ON messages (folder, date DESC);

      CREATE TABLE IF NOT EXISTS message_bodies (
        folder TEXT NOT NULL,
        uid INTEGER NOT NULL,
        html TEXT,
        text_content TEXT,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        cached_at INTEGER NOT NULL,
        PRIMARY KEY (folder, uid)
      );

      CREATE TABLE IF NOT EXISTS sent_audit (
        message_id TEXT PRIMARY KEY,
        sent_by_user TEXT NOT NULL,
        sent_at INTEGER NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        folder UNINDEXED,
        uid UNINDEXED,
        subject,
        sender,
        recipients,
        snippet,
        body_text
      );
    `)

    this.initialized = true
  }

  saveFolders(folders: FolderSummary[]): void {
    this.ensureSchema()
    const incomingPaths = new Set(folders.map(f => f.path))
    const existingRows = this.sql.exec<{path: string}>('SELECT path FROM folders').toArray()
    for (const row of existingRows) {
      if (!incomingPaths.has(row.path)) {
        this.sql.exec('DELETE FROM folders WHERE path = ?', row.path)
      }
    }

    for (const f of folders) {
      this.sql.exec(
        `INSERT INTO folders (path, name, special_use, total_messages, unread_messages, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           name = excluded.name,
           special_use = excluded.special_use,
           total_messages = excluded.total_messages,
           unread_messages = excluded.unread_messages,
           updated_at = excluded.updated_at`,
        f.path,
        f.name,
        f.specialUse ?? null,
        f.totalMessages,
        f.unreadMessages,
        f.updatedAt,
      )
    }
  }

  listFolders(): FolderSummary[] {
    this.ensureSchema()
    const rows = this.sql
      .exec<{
        path: string
        name: string
        special_use: string | null
        total_messages: number
        unread_messages: number
        updated_at: number
      }>('SELECT path, name, special_use, total_messages, unread_messages, updated_at FROM folders ORDER BY path ASC')
      .toArray()

    const orderWeight = (special?: string | null): number => {
      switch (special) {
        case 'inbox':
          return 0
        case 'sent':
          return 1
        case 'drafts':
          return 2
        case 'archive':
          return 3
        case 'junk':
          return 4
        case 'trash':
          return 5
        default:
          return 10
      }
    }

    return rows
      .sort((a, b) => orderWeight(a.special_use) - orderWeight(b.special_use) || a.name.localeCompare(b.name))
      .map(r => ({
        path: r.path,
        name: r.name,
        ...(r.special_use ? {specialUse: r.special_use as FolderSummary['specialUse']} : {}),
        totalMessages: r.total_messages,
        unreadMessages: r.unread_messages,
        updatedAt: r.updated_at,
      }))
  }

  saveSyncedMessages(folderPath: string, messages: SyncedMessageRecord[], windowUids: number[]): void {
    this.ensureSchema()

    if (windowUids.length === 0) {
      this.sql.exec('DELETE FROM messages WHERE folder = ?', folderPath)
      this.sql.exec('DELETE FROM message_bodies WHERE folder = ?', folderPath)
      this.sql.exec('DELETE FROM messages_fts WHERE folder = ?', folderPath)
      return
    }

    const minWindowUid = Math.min(...windowUids)
    const uidSet = new Set(windowUids)
    const storedInWindow = this.sql.exec<{uid: number}>('SELECT uid FROM messages WHERE folder = ? AND uid >= ?', folderPath, minWindowUid).toArray()

    for (const row of storedInWindow) {
      if (!uidSet.has(row.uid)) {
        this.deleteStoredUids(folderPath, [row.uid])
      }
    }

    for (const msg of messages) {
      const existingSnippetRow = this.sql.exec<{snippet: string}>('SELECT snippet FROM messages WHERE folder = ? AND uid = ?', folderPath, msg.uid).toArray()[0]
      const preservedSnippet = existingSnippetRow?.snippet || msg.snippet

      this.sql.exec(
        `INSERT INTO messages (
           folder, uid, message_id, thread_id, subject, from_json, to_json, cc_json,
           date, snippet, seen, flagged, answered, has_attachments, size, in_reply_to, references_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(folder, uid) DO UPDATE SET
           seen = excluded.seen,
           flagged = excluded.flagged,
           answered = excluded.answered,
           size = excluded.size,
           snippet = CASE WHEN messages.snippet != '' THEN messages.snippet ELSE excluded.snippet END`,
        msg.folder,
        msg.uid,
        msg.messageId,
        msg.threadId,
        msg.subject,
        JSON.stringify(msg.from),
        JSON.stringify(msg.to),
        JSON.stringify(msg.cc),
        msg.date,
        preservedSnippet,
        msg.seen ? 1 : 0,
        msg.flagged ? 1 : 0,
        msg.answered ? 1 : 0,
        msg.hasAttachments ? 1 : 0,
        msg.size,
        msg.inReplyTo ?? null,
        JSON.stringify(msg.references),
      )

      if (!existingSnippetRow) {
        const senderText = `${msg.from.name ?? ''} ${msg.from.address}`.trim()
        const rcptText = [...msg.to, ...msg.cc].map(r => `${r.name ?? ''} ${r.address}`.trim()).join(' ')
        this.sql.exec('DELETE FROM messages_fts WHERE folder = ? AND uid = ?', folderPath, msg.uid)
        this.sql.exec(
          'INSERT INTO messages_fts (folder, uid, subject, sender, recipients, snippet, body_text) VALUES (?, ?, ?, ?, ?, ?, ?)',
          folderPath,
          msg.uid,
          msg.subject,
          senderText,
          rcptText,
          preservedSnippet,
          '',
        )
      }
    }
  }

  saveParsedBody(folderPath: string, uid: number, payload: ParsedBodyPayload): void {
    this.ensureSchema()
    this.sql.exec(
      `INSERT INTO message_bodies (folder, uid, html, text_content, attachments_json, cached_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(folder, uid) DO UPDATE SET
         html = excluded.html,
         text_content = excluded.text_content,
         attachments_json = excluded.attachments_json,
         cached_at = excluded.cached_at`,
      folderPath,
      uid,
      payload.html ?? null,
      payload.textContent ?? null,
      JSON.stringify(payload.attachments),
      Date.now(),
    )

    if (payload.snippet) {
      this.sql.exec('UPDATE messages SET snippet = ? WHERE folder = ? AND uid = ?', payload.snippet, folderPath, uid)
    }

    const msgRow = this.sql
      .exec<{subject: string; from_json: string; to_json: string; cc_json: string}>(
        'SELECT subject, from_json, to_json, cc_json FROM messages WHERE folder = ? AND uid = ?',
        folderPath,
        uid,
      )
      .toArray()[0]

    if (msgRow) {
      const from = JSON.parse(msgRow.from_json) as MailAddress
      const to = JSON.parse(msgRow.to_json) as MailAddress[]
      const cc = JSON.parse(msgRow.cc_json) as MailAddress[]
      this.sql.exec('DELETE FROM messages_fts WHERE folder = ? AND uid = ?', folderPath, uid)
      this.sql.exec(
        'INSERT INTO messages_fts (folder, uid, subject, sender, recipients, snippet, body_text) VALUES (?, ?, ?, ?, ?, ?, ?)',
        folderPath,
        uid,
        msgRow.subject,
        `${from.name ?? ''} ${from.address}`.trim(),
        [...to, ...cc].map(r => `${r.name ?? ''} ${r.address}`.trim()).join(' '),
        payload.snippet,
        (payload.textContent ?? '').slice(0, 20_000),
      )
    }
  }

  recordSentAudit(messageId: string, sentByUser: string): void {
    this.ensureSchema()
    this.sql.exec(
      `INSERT INTO sent_audit (message_id, sent_by_user, sent_at)
       VALUES (?, ?, ?)
       ON CONFLICT(message_id) DO UPDATE SET sent_by_user = excluded.sent_by_user`,
      messageId,
      sentByUser,
      Date.now(),
    )
  }

  listMessages(meta: AccountMeta, opts: ListStoredMessagesOptions): MessageSummary[] {
    this.ensureSchema()
    const params: Array<string | number> = []
    const where: string[] = []

    const ftsMatch = opts.q ? buildFtsMatchQuery(opts.q) : undefined
    let sqlQuery: string

    if (ftsMatch) {
      sqlQuery = `
        SELECT m.*, sa.sent_by_user
        FROM messages_fts f
        JOIN messages m ON m.folder = f.folder AND m.uid = tonumber_safe
      `
      // Join directly on folder + CAST(f.uid AS INTEGER)
      sqlQuery = `
        SELECT m.*, sa.sent_by_user
        FROM messages_fts f
        JOIN messages m ON m.folder = f.folder AND m.uid = CAST(f.uid AS INTEGER)
        LEFT JOIN sent_audit sa ON sa.message_id = m.message_id
      `
      where.push('messages_fts MATCH ?')
      params.push(ftsMatch)
      if (opts.folder !== 'ALL') {
        where.push('m.folder = ?')
        params.push(opts.folder)
      }
    } else {
      sqlQuery = `
        SELECT m.*, sa.sent_by_user
        FROM messages m
        LEFT JOIN sent_audit sa ON sa.message_id = m.message_id
      `
      if (opts.folder !== 'ALL') {
        where.push('m.folder = ?')
        params.push(opts.folder)
      }
    }

    if (opts.starredOnly) {
      where.push('m.flagged = 1')
    }
    if (opts.unreadOnly) {
      where.push('m.seen = 0')
    }

    if (where.length > 0) {
      sqlQuery += ` WHERE ${where.join(' AND ')}`
    }
    sqlQuery += ' ORDER BY m.date DESC LIMIT ?'
    params.push(opts.limit)

    const rows = this.sql.exec<StoredMessageRow>(sqlQuery, ...params).toArray()
    return rows.map(row => mapRowToSummary(meta, row))
  }

  getMessageDetail(meta: AccountMeta, folderPath: string, uid: number): {summary?: MessageSummary; detail?: MessageDetail} {
    this.ensureSchema()
    const row = this.sql
      .exec<StoredMessageRow>(
        `SELECT m.*, sa.sent_by_user
         FROM messages m
         LEFT JOIN sent_audit sa ON sa.message_id = m.message_id
         WHERE m.folder = ? AND m.uid = ?`,
        folderPath,
        uid,
      )
      .toArray()[0]

    if (!row) {
      return {}
    }

    const summary = mapRowToSummary(meta, row)
    const bodyRow = this.sql
      .exec<{html: string | null; text_content: string | null; attachments_json: string}>(
        'SELECT html, text_content, attachments_json FROM message_bodies WHERE folder = ? AND uid = ?',
        folderPath,
        uid,
      )
      .toArray()[0]

    if (!bodyRow) {
      return {summary}
    }

    const attachments = JSON.parse(bodyRow.attachments_json) as AttachmentMeta[]
    return {
      summary,
      detail: {
        ...summary,
        ...(bodyRow.html ? {html: bodyRow.html} : {}),
        ...(bodyRow.text_content ? {textContent: bodyRow.text_content} : {}),
        attachments,
      },
    }
  }

  applyLocalFlagMutation(folderPath: string, uids: number[], field: 'seen' | 'flagged', value: boolean): void {
    this.ensureSchema()
    const numVal = value ? 1 : 0
    for (const uid of uids) {
      this.sql.exec(`UPDATE messages SET ${field} = ? WHERE folder = ? AND uid = ?`, numVal, folderPath, uid)
    }
    this.recomputeFolderUnread(folderPath)
  }

  deleteStoredUids(folderPath: string, uids: number[]): void {
    this.ensureSchema()
    for (const uid of uids) {
      this.sql.exec('DELETE FROM messages WHERE folder = ? AND uid = ?', folderPath, uid)
      this.sql.exec('DELETE FROM message_bodies WHERE folder = ? AND uid = ?', folderPath, uid)
      this.sql.exec('DELETE FROM messages_fts WHERE folder = ? AND uid = ?', folderPath, uid)
    }
    this.recomputeFolderUnread(folderPath)
  }

  private recomputeFolderUnread(folderPath: string): void {
    const counts = this.sql
      .exec<{total: number; unread: number}>(
        'SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN seen = 0 THEN 1 ELSE 0 END), 0) AS unread FROM messages WHERE folder = ?',
        folderPath,
      )
      .toArray()[0]
    if (counts) {
      this.sql.exec(
        'UPDATE folders SET total_messages = ?, unread_messages = ?, updated_at = ? WHERE path = ?',
        counts.total,
        counts.unread,
        Date.now(),
        folderPath,
      )
    }
  }
}

interface StoredMessageRow extends Record<string, SqlStorageValue> {
  folder: string
  uid: number
  message_id: string
  thread_id: string
  subject: string
  from_json: string
  to_json: string
  cc_json: string
  date: number
  snippet: string
  seen: number
  flagged: number
  answered: number
  has_attachments: number
  size: number
  in_reply_to: string | null
  references_json: string
  sent_by_user: string | null
}

function mapRowToSummary(meta: AccountMeta, row: StoredMessageRow): MessageSummary {
  return {
    accountEmail: meta.accountEmail,
    accountName: meta.accountName,
    accountColor: meta.accountColor,
    folder: row.folder,
    uid: row.uid,
    messageId: row.message_id,
    threadId: row.thread_id,
    subject: row.subject,
    from: JSON.parse(row.from_json) as MailAddress,
    to: JSON.parse(row.to_json) as MailAddress[],
    cc: JSON.parse(row.cc_json) as MailAddress[],
    date: row.date,
    snippet: row.snippet,
    seen: row.seen === 1,
    flagged: row.flagged === 1,
    answered: row.answered === 1,
    hasAttachments: row.has_attachments === 1,
    size: row.size,
    ...(row.in_reply_to ? {inReplyTo: row.in_reply_to} : {}),
    references: JSON.parse(row.references_json) as string[],
    ...(row.sent_by_user ? {sentByUser: row.sent_by_user} : {}),
  }
}
