import type {AccountConfig, ServerConfig} from '@/shared/config'
import {statusForError, type AppError} from '@/shared/result'
import type {RealtimeEvent, UpsertCalendarEventInput, UpsertContactInput} from '@/shared/types'
import type {DavStorage} from '@/worker/dav-storage'
import {deleteCalDavEvent, putCalDavEvent, syncCalDavAccount} from '@/worker/protocols/caldav'
import {deleteCardDavContact, putCardDavContact, syncCardDavAccount} from '@/worker/protocols/carddav'

const DAV_STALE_MS = 45_000

export interface DavHandlerContext {
  accountEmail: string
  account: AccountConfig
  server: ServerConfig
  davStore: DavStorage
  lastContactsSync: number
  setLastContactsSync: (ts: number) => void
  lastCalendarSync: number
  setLastCalendarSync: (ts: number) => void
  broadcast: (event: RealtimeEvent) => void
}

function jsonError(error: AppError): Response {
  return Response.json({ok: false, error}, {status: statusForError(error.code)})
}

export async function handleDavRequest(request: Request, url: URL, ctx: DavHandlerContext): Promise<Response | undefined> {
  const meta = {
    accountEmail: ctx.accountEmail,
    accountName: ctx.account.displayName,
    accountColor: ctx.account.color,
  }

  if (url.pathname === '/contacts') {
    if (!ctx.server.dav) {
      if (request.method === 'GET') {
        return Response.json({ok: true, data: {contacts: [], addressBooks: [], syncedAt: Date.now()}})
      }
      return jsonError({code: 'CONFIG_ERROR', message: `No DAV URL configured for "${ctx.accountEmail}"`})
    }

    const davBaseUrl = ctx.server.dav.url

    if (request.method === 'GET') {
      const q = url.searchParams.get('q') ?? undefined
      const forceSync = url.searchParams.get('sync') === 'true'

      if (forceSync || ctx.lastContactsSync === 0 || Date.now() - ctx.lastContactsSync > DAV_STALE_MS) {
        const synced = await syncCardDavAccount(davBaseUrl, ctx.accountEmail, ctx.account.password)
        if (synced.ok) {
          ctx.davStore.saveSyncedContacts(synced.data.addressBooks, synced.data.contacts)
          ctx.setLastContactsSync(Date.now())
        } else if (ctx.lastContactsSync === 0) {
          return jsonError(synced.error)
        }
      }

      const addressBooks = ctx.davStore.listAddressBooks().map(b => ({...b, accountEmail: ctx.accountEmail}))
      const contacts = ctx.davStore.listContacts(meta, q)
      return Response.json({
        ok: true,
        data: {
          contacts,
          addressBooks,
          syncedAt: ctx.lastContactsSync || Date.now(),
        },
      })
    }

    if (request.method === 'POST') {
      const input = (await request.json()) as UpsertContactInput
      let books = ctx.davStore.listAddressBooks()
      if (books.length === 0) {
        const synced = await syncCardDavAccount(davBaseUrl, ctx.accountEmail, ctx.account.password)
        if (!synced.ok) {
          return jsonError(synced.error)
        }
        ctx.davStore.saveSyncedContacts(synced.data.addressBooks, synced.data.contacts)
        ctx.setLastContactsSync(Date.now())
        books = synced.data.addressBooks
      }

      const targetBookUrl = input.addressBookUrl || books[0]?.url
      if (!targetBookUrl) {
        return jsonError({code: 'NOT_FOUND', message: `No CardDAV address book found for "${ctx.accountEmail}"`})
      }

      const savedRes = await putCardDavContact({
        davBaseUrl,
        username: ctx.accountEmail,
        password: ctx.account.password,
        addressBookUrl: targetBookUrl,
        input,
      })
      if (!savedRes.ok) {
        return jsonError(savedRes.error)
      }

      ctx.davStore.upsertContact(savedRes.data)
      ctx.broadcast({type: 'contacts_updated', accountEmail: ctx.accountEmail, ts: Date.now()})

      const item = ctx.davStore.listContacts(meta).find(c => c.href === savedRes.data.href)
      return Response.json({ok: true, data: {contact: item}})
    }

    if (request.method === 'DELETE') {
      const href = url.searchParams.get('href')
      const etag = url.searchParams.get('etag') ?? undefined
      if (!href) {
        return jsonError({code: 'VALIDATION_ERROR', message: 'Missing contact href'})
      }

      const delRes = await deleteCardDavContact({
        davBaseUrl,
        username: ctx.accountEmail,
        password: ctx.account.password,
        href,
        ...(etag ? {etag} : {}),
      })
      if (!delRes.ok) {
        return jsonError(delRes.error)
      }

      ctx.davStore.deleteContact(href)
      ctx.broadcast({type: 'contacts_updated', accountEmail: ctx.accountEmail, ts: Date.now()})
      return Response.json({ok: true, data: {deleted: true}})
    }
  }

  if (url.pathname === '/calendar/events') {
    if (!ctx.server.dav) {
      if (request.method === 'GET') {
        return Response.json({ok: true, data: {events: [], calendars: [], syncedAt: Date.now()}})
      }
      return jsonError({code: 'CONFIG_ERROR', message: `No DAV URL configured for "${ctx.accountEmail}"`})
    }

    const davBaseUrl = ctx.server.dav.url

    if (request.method === 'GET') {
      const forceSync = url.searchParams.get('sync') === 'true'

      if (forceSync || ctx.lastCalendarSync === 0 || Date.now() - ctx.lastCalendarSync > DAV_STALE_MS) {
        const synced = await syncCalDavAccount(davBaseUrl, ctx.accountEmail, ctx.account.password)
        if (synced.ok) {
          ctx.davStore.saveSyncedCalendars(synced.data.calendars, synced.data.events)
          ctx.setLastCalendarSync(Date.now())
        } else if (ctx.lastCalendarSync === 0) {
          return jsonError(synced.error)
        }
      }

      const calendars = ctx.davStore.listCalendars().map(c => ({
        ...c,
        accountEmail: ctx.accountEmail,
        accountColor: c.color || ctx.account.color,
        accountName: ctx.account.displayName,
      }))
      const events = ctx.davStore.listCalendarEvents(meta)
      return Response.json({
        ok: true,
        data: {
          events,
          calendars,
          syncedAt: ctx.lastCalendarSync || Date.now(),
        },
      })
    }

    if (request.method === 'POST') {
      const input = (await request.json()) as UpsertCalendarEventInput
      let calendars = ctx.davStore.listCalendars()
      if (calendars.length === 0) {
        const synced = await syncCalDavAccount(davBaseUrl, ctx.accountEmail, ctx.account.password)
        if (!synced.ok) {
          return jsonError(synced.error)
        }
        ctx.davStore.saveSyncedCalendars(synced.data.calendars, synced.data.events)
        ctx.setLastCalendarSync(Date.now())
        calendars = synced.data.calendars
      }

      const targetCalUrl = input.calendarUrl || calendars[0]?.url
      if (!targetCalUrl) {
        return jsonError({code: 'NOT_FOUND', message: `No CalDAV calendar found for "${ctx.accountEmail}"`})
      }

      const savedRes = await putCalDavEvent({
        davBaseUrl,
        username: ctx.accountEmail,
        password: ctx.account.password,
        calendarUrl: targetCalUrl,
        input,
      })
      if (!savedRes.ok) {
        return jsonError(savedRes.error)
      }

      ctx.davStore.upsertCalendarEvent(savedRes.data)
      ctx.broadcast({type: 'calendar_updated', accountEmail: ctx.accountEmail, ts: Date.now()})

      const item = ctx.davStore.listCalendarEvents(meta).find(e => e.href === savedRes.data.href)
      return Response.json({ok: true, data: {event: item}})
    }

    if (request.method === 'DELETE') {
      const href = url.searchParams.get('href')
      const etag = url.searchParams.get('etag') ?? undefined
      if (!href) {
        return jsonError({code: 'VALIDATION_ERROR', message: 'Missing event href'})
      }

      const delRes = await deleteCalDavEvent({
        davBaseUrl,
        username: ctx.accountEmail,
        password: ctx.account.password,
        href,
        ...(etag ? {etag} : {}),
      })
      if (!delRes.ok) {
        return jsonError(delRes.error)
      }

      ctx.davStore.deleteCalendarEvent(href)
      ctx.broadcast({type: 'calendar_updated', accountEmail: ctx.accountEmail, ts: Date.now()})
      return Response.json({ok: true, data: {deleted: true}})
    }
  }

  return undefined
}
