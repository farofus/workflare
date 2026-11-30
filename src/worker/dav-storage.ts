import type {AddressBookSummary, CalendarEventItem, CalendarSummary, ContactEmailItem, ContactFieldItem, ContactItem} from '@/shared/dav-types'
import type {SyncedCalendarEventRecord} from '@/worker/protocols/caldav'
import type {SyncedContactRecord} from '@/worker/protocols/carddav'

interface AccountMeta {
  accountEmail: string
  accountName: string
  accountColor: string
}

function buildFtsMatchQuery(rawQuery: string): string | undefined {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map(token => token.replace(/["*^():]/g, '').trim())
    .filter(token => token.length > 0)

  if (tokens.length === 0) return undefined
  return tokens.map(t => `"${t}"*`).join(' AND ')
}

export class DavStorage {
  private readonly sql: SqlStorage
  private initialized = false

  constructor(sql: SqlStorage) {
    this.sql = sql
  }

  ensureSchema(): void {
    if (this.initialized) return

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS address_books (
        url TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        ctag TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS contacts (
        href TEXT PRIMARY KEY,
        uid TEXT NOT NULL,
        etag TEXT,
        address_book_url TEXT NOT NULL,
        full_name TEXT NOT NULL,
        first_name TEXT,
        last_name TEXT,
        emails_json TEXT NOT NULL DEFAULT '[]',
        phones_json TEXT NOT NULL DEFAULT '[]',
        organization TEXT,
        title TEXT,
        notes TEXT,
        vcard_raw TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_contacts_name ON contacts (full_name COLLATE NOCASE ASC);

      CREATE VIRTUAL TABLE IF NOT EXISTS contacts_fts USING fts5(
        href UNINDEXED,
        full_name,
        emails_text,
        phones_text,
        organization,
        notes
      );

      CREATE TABLE IF NOT EXISTS calendars (
        url TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        color TEXT,
        ctag TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS calendar_events (
        href TEXT PRIMARY KEY,
        uid TEXT NOT NULL,
        etag TEXT,
        calendar_url TEXT NOT NULL,
        summary TEXT NOT NULL,
        description TEXT,
        location TEXT,
        starts_at INTEGER NOT NULL,
        ends_at INTEGER NOT NULL,
        all_day INTEGER NOT NULL DEFAULT 0,
        rrule TEXT,
        attendees_json TEXT NOT NULL DEFAULT '[]',
        ics_raw TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_calendar_events_start ON calendar_events (starts_at ASC);
    `)

    this.initialized = true
  }

  saveSyncedContacts(addressBooks: AddressBookSummary[], contacts: SyncedContactRecord[]): void {
    this.ensureSchema()

    const bookUrls = new Set(addressBooks.map(b => b.url))
    for (const row of this.sql.exec<{url: string}>('SELECT url FROM address_books').toArray()) {
      if (!bookUrls.has(row.url)) {
        this.sql.exec('DELETE FROM address_books WHERE url = ?', row.url)
      }
    }
    for (const book of addressBooks) {
      this.sql.exec(
        `INSERT INTO address_books (url, display_name, ctag, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(url) DO UPDATE SET
           display_name = excluded.display_name,
           ctag = excluded.ctag,
           updated_at = excluded.updated_at`,
        book.url,
        book.displayName,
        book.ctag ?? null,
        book.updatedAt,
      )
    }

    const incomingHrefs = new Set(contacts.map(c => c.href))
    for (const row of this.sql.exec<{href: string}>('SELECT href FROM contacts').toArray()) {
      if (!incomingHrefs.has(row.href)) {
        this.deleteContact(row.href)
      }
    }

    for (const contact of contacts) {
      this.upsertContact(contact)
    }
  }

  upsertContact(contact: SyncedContactRecord): void {
    this.ensureSchema()
    const now = Date.now()
    this.sql.exec(
      `INSERT INTO contacts (
         href, uid, etag, address_book_url, full_name, first_name, last_name,
         emails_json, phones_json, organization, title, notes, vcard_raw, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(href) DO UPDATE SET
         uid = excluded.uid,
         etag = excluded.etag,
         address_book_url = excluded.address_book_url,
         full_name = excluded.full_name,
         first_name = excluded.first_name,
         last_name = excluded.last_name,
         emails_json = excluded.emails_json,
         phones_json = excluded.phones_json,
         organization = excluded.organization,
         title = excluded.title,
         notes = excluded.notes,
         vcard_raw = excluded.vcard_raw,
         updated_at = excluded.updated_at`,
      contact.href,
      contact.uid,
      contact.etag ?? null,
      contact.addressBookUrl,
      contact.fullName,
      contact.firstName ?? null,
      contact.lastName ?? null,
      JSON.stringify(contact.emails),
      JSON.stringify(contact.phones),
      contact.organization ?? null,
      contact.title ?? null,
      contact.notes ?? null,
      contact.vcardRaw,
      now,
    )

    this.sql.exec('DELETE FROM contacts_fts WHERE href = ?', contact.href)
    this.sql.exec(
      'INSERT INTO contacts_fts (href, full_name, emails_text, phones_text, organization, notes) VALUES (?, ?, ?, ?, ?, ?)',
      contact.href,
      contact.fullName,
      contact.emails.map(e => e.value).join(' '),
      contact.phones.map(p => p.value).join(' '),
      contact.organization ?? '',
      contact.notes ?? '',
    )
  }

  deleteContact(href: string): void {
    this.ensureSchema()
    this.sql.exec('DELETE FROM contacts WHERE href = ?', href)
    this.sql.exec('DELETE FROM contacts_fts WHERE href = ?', href)
  }

  listAddressBooks(): AddressBookSummary[] {
    this.ensureSchema()
    return this.sql
      .exec<{url: string; display_name: string; ctag: string | null; updated_at: number}>(
        'SELECT url, display_name, ctag, updated_at FROM address_books ORDER BY display_name ASC',
      )
      .toArray()
      .map(r => ({
        url: r.url,
        displayName: r.display_name,
        ...(r.ctag ? {ctag: r.ctag} : {}),
        updatedAt: r.updated_at,
      }))
  }

  listContacts(meta: AccountMeta, q?: string): ContactItem[] {
    this.ensureSchema()
    const ftsMatch = q ? buildFtsMatchQuery(q) : undefined

    const rows = ftsMatch
      ? this.sql
          .exec<StoredContactRow>(
            `SELECT c.* FROM contacts_fts f
             JOIN contacts c ON c.href = f.href
             WHERE contacts_fts MATCH ?
             ORDER BY c.full_name COLLATE NOCASE ASC`,
            ftsMatch,
          )
          .toArray()
      : this.sql.exec<StoredContactRow>('SELECT * FROM contacts ORDER BY full_name COLLATE NOCASE ASC').toArray()

    return rows.map(r => mapRowToContact(meta, r))
  }

  saveSyncedCalendars(calendars: CalendarSummary[], events: SyncedCalendarEventRecord[]): void {
    this.ensureSchema()

    const calUrls = new Set(calendars.map(c => c.url))
    for (const row of this.sql.exec<{url: string}>('SELECT url FROM calendars').toArray()) {
      if (!calUrls.has(row.url)) {
        this.sql.exec('DELETE FROM calendars WHERE url = ?', row.url)
      }
    }
    for (const cal of calendars) {
      this.sql.exec(
        `INSERT INTO calendars (url, display_name, color, ctag, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(url) DO UPDATE SET
           display_name = excluded.display_name,
           color = excluded.color,
           ctag = excluded.ctag,
           updated_at = excluded.updated_at`,
        cal.url,
        cal.displayName,
        cal.color ?? null,
        cal.ctag ?? null,
        cal.updatedAt,
      )
    }

    const incomingHrefs = new Set(events.map(e => e.href))
    for (const row of this.sql.exec<{href: string}>('SELECT href FROM calendar_events').toArray()) {
      if (!incomingHrefs.has(row.href)) {
        this.deleteCalendarEvent(row.href)
      }
    }

    for (const event of events) {
      this.upsertCalendarEvent(event)
    }
  }

  upsertCalendarEvent(event: SyncedCalendarEventRecord): void {
    this.ensureSchema()
    this.sql.exec(
      `INSERT INTO calendar_events (
         href, uid, etag, calendar_url, summary, description, location,
         starts_at, ends_at, all_day, rrule, attendees_json, ics_raw, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(href) DO UPDATE SET
         uid = excluded.uid,
         etag = excluded.etag,
         calendar_url = excluded.calendar_url,
         summary = excluded.summary,
         description = excluded.description,
         location = excluded.location,
         starts_at = excluded.starts_at,
         ends_at = excluded.ends_at,
         all_day = excluded.all_day,
         rrule = excluded.rrule,
         attendees_json = excluded.attendees_json,
         ics_raw = excluded.ics_raw,
         updated_at = excluded.updated_at`,
      event.href,
      event.uid,
      event.etag ?? null,
      event.calendarUrl,
      event.summary,
      event.description ?? null,
      event.location ?? null,
      event.startsAt,
      event.endsAt,
      event.allDay ? 1 : 0,
      event.rrule ?? null,
      JSON.stringify(event.attendees),
      event.icsRaw,
      Date.now(),
    )
  }

  deleteCalendarEvent(href: string): void {
    this.ensureSchema()
    this.sql.exec('DELETE FROM calendar_events WHERE href = ?', href)
  }

  listCalendars(): CalendarSummary[] {
    this.ensureSchema()
    return this.sql
      .exec<{url: string; display_name: string; color: string | null; ctag: string | null; updated_at: number}>(
        'SELECT url, display_name, color, ctag, updated_at FROM calendars ORDER BY display_name ASC',
      )
      .toArray()
      .map(r => ({
        url: r.url,
        displayName: r.display_name,
        ...(r.color ? {color: r.color} : {}),
        ...(r.ctag ? {ctag: r.ctag} : {}),
        updatedAt: r.updated_at,
      }))
  }

  listCalendarEvents(meta: AccountMeta): CalendarEventItem[] {
    this.ensureSchema()
    const calMap = new Map(this.listCalendars().map(c => [c.url, c]))
    return this.sql
      .exec<StoredCalendarEventRow>('SELECT * FROM calendar_events ORDER BY starts_at ASC')
      .toArray()
      .map(r => {
        const cal = calMap.get(r.calendar_url)
        return {
          accountEmail: meta.accountEmail,
          accountName: meta.accountName,
          accountColor: cal?.color || meta.accountColor,
          uid: r.uid,
          href: r.href,
          ...(r.etag ? {etag: r.etag} : {}),
          calendarUrl: r.calendar_url,
          ...(cal?.displayName ? {calendarName: cal.displayName} : {}),
          summary: r.summary,
          ...(r.description ? {description: r.description} : {}),
          ...(r.location ? {location: r.location} : {}),
          startsAt: r.starts_at,
          endsAt: r.ends_at,
          allDay: r.all_day === 1,
          ...(r.rrule ? {rrule: r.rrule} : {}),
          attendees: JSON.parse(r.attendees_json) as string[],
          updatedAt: r.updated_at,
        }
      })
  }
}

interface StoredContactRow extends Record<string, SqlStorageValue> {
  href: string
  uid: string
  etag: string | null
  address_book_url: string
  full_name: string
  first_name: string | null
  last_name: string | null
  emails_json: string
  phones_json: string
  organization: string | null
  title: string | null
  notes: string | null
  vcard_raw: string
  updated_at: number
}

interface StoredCalendarEventRow extends Record<string, SqlStorageValue> {
  href: string
  uid: string
  etag: string | null
  calendar_url: string
  summary: string
  description: string | null
  location: string | null
  starts_at: number
  ends_at: number
  all_day: number
  rrule: string | null
  attendees_json: string
  ics_raw: string
  updated_at: number
}

function mapRowToContact(meta: AccountMeta, row: StoredContactRow): ContactItem {
  return {
    accountEmail: meta.accountEmail,
    accountName: meta.accountName,
    accountColor: meta.accountColor,
    uid: row.uid,
    href: row.href,
    ...(row.etag ? {etag: row.etag} : {}),
    addressBookUrl: row.address_book_url,
    fullName: row.full_name,
    ...(row.first_name ? {firstName: row.first_name} : {}),
    ...(row.last_name ? {lastName: row.last_name} : {}),
    emails: JSON.parse(row.emails_json) as ContactEmailItem[],
    phones: JSON.parse(row.phones_json) as ContactFieldItem[],
    ...(row.organization ? {organization: row.organization} : {}),
    ...(row.title ? {title: row.title} : {}),
    ...(row.notes ? {notes: row.notes} : {}),
    updatedAt: row.updated_at,
  }
}
