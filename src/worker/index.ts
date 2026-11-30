import {Hono, type Context} from 'hono'
import type {ContentfulStatusCode} from 'hono/utils/http-status'
import {validator} from 'hono/validator'
import {z} from 'zod'

import {
  canDeletePermanently,
  canMutateMail,
  normalizeSupportedLocale,
  parseWorkflareConfig,
  resolveAccountAccess,
  resolveSenderIdentity,
  resolveUserAccounts,
  type WorkflareConfig,
} from '@/shared/config'
import {statusForError, type AppError, type Result} from '@/shared/result'
import {
  CalendarEventsQuerySchema,
  ContactsQuerySchema,
  DeleteDavResourceQuerySchema,
  MessageListQuerySchema,
  MutateMessageSchema,
  SendMailSchema,
  UpsertCalendarEventSchema,
  UpsertContactSchema,
  type AccountFoldersResponse,
  type CalendarEventItem,
  type CalendarEventsListResponse,
  type ContactItem,
  type ContactsListResponse,
  type FolderSummary,
  type MessageDetail,
  type MessageSummary,
  type MessagesListResponse,
  type SessionInfo,
} from '@/shared/types'
import {AccountDO} from '@/worker/account-do'
import {authenticateRequest, type AuthenticatedPrincipal} from '@/worker/auth'
import type {WorkerEnv} from '@/worker/env'

interface AppVariables {
  config: WorkflareConfig
  principal: AuthenticatedPrincipal
}

type AppBindings = {Bindings: WorkerEnv; Variables: AppVariables}

const app = new Hono<AppBindings>()

function respondError(error: AppError): Response {
  return Response.json({ok: false, error}, {status: statusForError(error.code)})
}

function respondJsonError<C extends Context>(c: C, error: AppError) {
  return c.json({ok: false as const, error}, statusForError(error.code) as ContentfulStatusCode)
}

function getAccountStub(env: WorkerEnv, accountEmail: string): DurableObjectStub {
  const id = env.ACCOUNT_DO.idFromName(accountEmail)
  return env.ACCOUNT_DO.get(id)
}

async function callAccountDO(env: WorkerEnv, accountEmail: string, actorEmail: string, pathAndQuery: string, init?: RequestInit): Promise<Response> {
  const stub = getAccountStub(env, accountEmail)
  const headers = new Headers(init?.headers)
  headers.set('x-account-email', accountEmail)
  headers.set('x-actor-email', actorEmail)
  return stub.fetch(new Request(`https://account.internal${pathAndQuery}`, {...init, headers}))
}

async function proxyAccountDOJson<T, C extends Context>(
  c: C,
  env: WorkerEnv,
  accountEmail: string,
  actorEmail: string,
  pathAndQuery: string,
  init?: RequestInit,
) {
  const res = await callAccountDO(env, accountEmail, actorEmail, pathAndQuery, init)
  const payload = (await res.json()) as Result<T, AppError>
  if (!payload.ok) {
    return respondJsonError(c, payload.error)
  }
  return c.json({ok: true as const, data: payload.data}, 200)
}

app.get('/health', c => {
  const cfg = parseWorkflareConfig(c.env.WORKFLARE_CONFIG)
  return c.json(
    {
      ok: cfg.ok,
      service: 'workflare',
      environment: c.env.ENVIRONMENT ?? 'production',
    },
    cfg.ok ? 200 : 500,
  )
})

app.use('/api/*', async (c, next) => {
  const cfgRes = parseWorkflareConfig(c.env.WORKFLARE_CONFIG)
  if (!cfgRes.ok) {
    return respondError(cfgRes.error)
  }
  const authRes = await authenticateRequest(c.req.raw, c.env, cfgRes.data)
  if (!authRes.ok) {
    return respondError(authRes.error)
  }
  c.set('config', cfgRes.data)
  c.set('principal', authRes.data)
  return next()
})

const FoldersQuerySchema = z.object({
  sync: z.enum(['true', 'false']).optional(),
})

const MessagesRpcQuerySchema = MessageListQuerySchema.extend({
  sync: z.enum(['true', 'false']).optional(),
})

const MessageDetailQuerySchema = z.object({
  folder: z.string().min(1).default('INBOX'),
})

const SyncBodySchema = z.object({
  folder: z.string().min(1).default('INBOX'),
})

const apiRoutes = app
  .get('/api/session', c => {
    const config = c.get('config')
    const principal = c.get('principal')
    const accounts = resolveUserAccounts(config, principal.email)

    const normalizedDefaultLocale = normalizeSupportedLocale(config.defaultLocale)
    const session: SessionInfo = {
      userEmail: principal.email,
      authMode: principal.mode,
      ...(normalizedDefaultLocale ? {defaultLocale: normalizedDefaultLocale} : {}),
      ...(principal.mode === 'dev-bypass' ? {devSwitchableUsers: Object.keys(config.users)} : {}),
      accounts,
    }
    return c.json({ok: true as const, data: session}, 200)
  })
  .get(
    '/api/accounts/:account/folders',
    validator('query', (value, c) => {
      const parsed = FoldersQuerySchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid folder query parameters',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const accountParam = decodeURIComponent(c.req.param('account'))
      const query = c.req.valid('query')

      const access = resolveAccountAccess(config, principal.email, accountParam)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }

      const sync = query.sync === 'true' ? '?sync=true' : ''
      const doRes = await callAccountDO(c.env, access.data.email, principal.email, `/folders${sync}`)
      const body = (await doRes.json()) as Result<{folders: FolderSummary[]; lastSyncedAt?: number}, AppError>
      if (!body.ok) {
        return respondJsonError(c, body.error)
      }

      const responseData: AccountFoldersResponse = {
        accountEmail: access.data.email,
        role: access.data.role,
        folders: body.data.folders,
        ...(body.data.lastSyncedAt ? {lastSyncedAt: body.data.lastSyncedAt} : {}),
      }
      return c.json({ok: true as const, data: responseData}, 200)
    },
  )
  .get(
    '/api/messages',
    validator('query', (value, c) => {
      const parsed = MessagesRpcQuerySchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid message query parameters',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const query = c.req.valid('query')
      const syncFlag = query.sync === 'true'

      const buildDoSearch = (folderName: string): string => {
        const sp = new URLSearchParams({
          folder: folderName,
          limit: String(query.limit),
          ...(query.q ? {q: query.q} : {}),
          ...(query.starredOnly ? {starredOnly: 'true'} : {}),
          ...(query.unreadOnly ? {unreadOnly: 'true'} : {}),
          ...(syncFlag ? {sync: 'true'} : {}),
        })
        return `/messages?${sp.toString()}`
      }

      if (query.account === 'all') {
        const accounts = resolveUserAccounts(config, principal.email)
        const results = await Promise.all(
          accounts.map(async acc => {
            const res = await callAccountDO(c.env, acc.email, principal.email, buildDoSearch(query.folder))
            if (!res.ok) return []
            const payload = (await res.json()) as {ok: boolean; data?: {messages: MessageSummary[]}}
            return payload.ok && payload.data ? payload.data.messages : []
          }),
        )

        const merged = results
          .flat()
          .sort((a, b) => b.date - a.date)
          .slice(0, query.limit)

        const data: MessagesListResponse = {
          messages: merged,
          syncedAt: Date.now(),
        }
        return c.json({ok: true as const, data}, 200)
      }

      const access = resolveAccountAccess(config, principal.email, query.account)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }

      return proxyAccountDOJson<MessagesListResponse, typeof c>(c, c.env, access.data.email, principal.email, buildDoSearch(query.folder))
    },
  )
  .get(
    '/api/accounts/:account/messages/:uid',
    validator('query', (value, c) => {
      const parsed = MessageDetailQuerySchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid message detail query',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const accountParam = decodeURIComponent(c.req.param('account'))
      const uid = Number.parseInt(c.req.param('uid'), 10)
      const {folder} = c.req.valid('query')

      if (!Number.isFinite(uid) || uid <= 0) {
        return respondJsonError(c, {code: 'VALIDATION_ERROR', message: 'Invalid message UID'})
      }

      const access = resolveAccountAccess(config, principal.email, accountParam)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }

      const sp = new URLSearchParams({folder, uid: String(uid)})
      return proxyAccountDOJson<MessageDetail, typeof c>(c, c.env, access.data.email, principal.email, `/message?${sp.toString()}`)
    },
  )
  .post(
    '/api/accounts/:account/sync',
    validator('json', (value, c) => {
      const parsed = SyncBodySchema.safeParse(value ?? {})
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid sync payload',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const accountParam = decodeURIComponent(c.req.param('account'))
      const body = c.req.valid('json')

      const access = resolveAccountAccess(config, principal.email, accountParam)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }

      return proxyAccountDOJson<{syncedAt: number}, typeof c>(c, c.env, access.data.email, principal.email, '/sync', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
      })
    },
  )
  .post(
    '/api/accounts/:account/mutate',
    validator('json', (value, c) => {
      const parsed = MutateMessageSchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid mutation payload',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const accountParam = decodeURIComponent(c.req.param('account'))
      const payload = c.req.valid('json')

      const access = resolveAccountAccess(config, principal.email, accountParam)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }

      if (payload.action === 'deletePermanent') {
        if (!canDeletePermanently(access.data.role)) {
          return respondJsonError(c, {
            code: 'FORBIDDEN',
            message: `Role "${access.data.role}" cannot permanently delete messages in "${access.data.email}"`,
          })
        }
      } else if (!canMutateMail(access.data.role)) {
        return respondJsonError(c, {
          code: 'FORBIDDEN',
          message: `Role "${access.data.role}" has read-only access to "${access.data.email}"`,
        })
      }

      return proxyAccountDOJson<{updated: number}, typeof c>(c, c.env, access.data.email, principal.email, '/mutate', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      })
    },
  )
  .post(
    '/api/send',
    validator('json', (value, c) => {
      const parsed = SendMailSchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid outbound message payload',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const payload = c.req.valid('json')

      const access = resolveAccountAccess(config, principal.email, payload.accountEmail)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }

      const senderRes = resolveSenderIdentity(access.data, payload.fromEmail)
      if (!senderRes.ok) {
        return respondJsonError(c, senderRes.error)
      }

      return proxyAccountDOJson<{messageId: string}, typeof c>(c, c.env, access.data.email, principal.email, '/send', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          input: payload,
          senderEmail: senderRes.data.email,
          senderName: senderRes.data.displayName,
        }),
      })
    },
  )
  .get(
    '/api/contacts',
    validator('query', (value, c) => {
      const parsed = ContactsQuerySchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid contacts query parameters',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const query = c.req.valid('query')

      const sp = new URLSearchParams({
        ...(query.q ? {q: query.q} : {}),
        ...(query.sync === 'true' ? {sync: 'true'} : {}),
      })
      const doPath = `/contacts${sp.toString() ? `?${sp.toString()}` : ''}`

      if (query.account === 'all') {
        const accounts = resolveUserAccounts(config, principal.email).filter(a => a.hasDav)
        const results = await Promise.all(
          accounts.map(async acc => {
            const res = await callAccountDO(c.env, acc.email, principal.email, doPath)
            if (!res.ok) return undefined
            const payload = (await res.json()) as {ok: boolean; data?: ContactsListResponse}
            return payload.ok ? payload.data : undefined
          }),
        )

        const mergedContacts = results.flatMap(r => r?.contacts ?? []).sort((a, b) => a.fullName.localeCompare(b.fullName, undefined, {sensitivity: 'base'}))
        const mergedBooks = results.flatMap(r => r?.addressBooks ?? [])
        const data: ContactsListResponse = {
          contacts: mergedContacts,
          addressBooks: mergedBooks,
          syncedAt: Date.now(),
        }
        return c.json({ok: true as const, data}, 200)
      }

      const access = resolveAccountAccess(config, principal.email, query.account)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }
      return proxyAccountDOJson<ContactsListResponse, typeof c>(c, c.env, access.data.email, principal.email, doPath)
    },
  )
  .post(
    '/api/contacts',
    validator('json', (value, c) => {
      const parsed = UpsertContactSchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid contact payload',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const payload = c.req.valid('json')

      const access = resolveAccountAccess(config, principal.email, payload.accountEmail)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }
      if (!canMutateMail(access.data.role)) {
        return respondJsonError(c, {
          code: 'FORBIDDEN',
          message: `Role "${access.data.role}" cannot modify contacts in "${access.data.email}"`,
        })
      }

      return proxyAccountDOJson<{contact?: ContactItem}, typeof c>(c, c.env, access.data.email, principal.email, '/contacts', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      })
    },
  )
  .delete(
    '/api/accounts/:account/contacts',
    validator('query', (value, c) => {
      const parsed = DeleteDavResourceQuerySchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid contact delete query',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const accountParam = decodeURIComponent(c.req.param('account'))
      const query = c.req.valid('query')

      const access = resolveAccountAccess(config, principal.email, accountParam)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }
      if (!canMutateMail(access.data.role)) {
        return respondJsonError(c, {
          code: 'FORBIDDEN',
          message: `Role "${access.data.role}" cannot delete contacts in "${access.data.email}"`,
        })
      }

      const sp = new URLSearchParams({href: query.href, ...(query.etag ? {etag: query.etag} : {})})
      return proxyAccountDOJson<{deleted: true}, typeof c>(c, c.env, access.data.email, principal.email, `/contacts?${sp.toString()}`, {
        method: 'DELETE',
      })
    },
  )
  .get(
    '/api/calendar/events',
    validator('query', (value, c) => {
      const parsed = CalendarEventsQuerySchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid calendar query parameters',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const query = c.req.valid('query')

      const sp = new URLSearchParams(query.sync === 'true' ? {sync: 'true'} : {})
      const doPath = `/calendar/events${sp.toString() ? `?${sp.toString()}` : ''}`

      if (query.account === 'all') {
        const accounts = resolveUserAccounts(config, principal.email).filter(a => a.hasDav)
        const results = await Promise.all(
          accounts.map(async acc => {
            const res = await callAccountDO(c.env, acc.email, principal.email, doPath)
            if (!res.ok) return undefined
            const payload = (await res.json()) as {ok: boolean; data?: CalendarEventsListResponse}
            return payload.ok ? payload.data : undefined
          }),
        )

        const mergedEvents = results.flatMap(r => r?.events ?? []).sort((a, b) => a.startsAt - b.startsAt)
        const mergedCalendars = results.flatMap(r => r?.calendars ?? [])
        const data: CalendarEventsListResponse = {
          events: mergedEvents,
          calendars: mergedCalendars,
          syncedAt: Date.now(),
        }
        return c.json({ok: true as const, data}, 200)
      }

      const access = resolveAccountAccess(config, principal.email, query.account)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }
      return proxyAccountDOJson<CalendarEventsListResponse, typeof c>(c, c.env, access.data.email, principal.email, doPath)
    },
  )
  .post(
    '/api/calendar/events',
    validator('json', (value, c) => {
      const parsed = UpsertCalendarEventSchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid calendar event payload',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const payload = c.req.valid('json')

      const access = resolveAccountAccess(config, principal.email, payload.accountEmail)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }
      if (!canMutateMail(access.data.role)) {
        return respondJsonError(c, {
          code: 'FORBIDDEN',
          message: `Role "${access.data.role}" cannot modify calendar events in "${access.data.email}"`,
        })
      }

      return proxyAccountDOJson<{event?: CalendarEventItem}, typeof c>(c, c.env, access.data.email, principal.email, '/calendar/events', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      })
    },
  )
  .delete(
    '/api/accounts/:account/calendar/events',
    validator('query', (value, c) => {
      const parsed = DeleteDavResourceQuerySchema.safeParse(value)
      if (!parsed.success) {
        return respondJsonError(c, {
          code: 'VALIDATION_ERROR',
          message: 'Invalid calendar event delete query',
          details: {issues: parsed.error.issues},
        })
      }
      return parsed.data
    }),
    async c => {
      const config = c.get('config')
      const principal = c.get('principal')
      const accountParam = decodeURIComponent(c.req.param('account'))
      const query = c.req.valid('query')

      const access = resolveAccountAccess(config, principal.email, accountParam)
      if (!access.ok) {
        return respondJsonError(c, access.error)
      }
      if (!canMutateMail(access.data.role)) {
        return respondJsonError(c, {
          code: 'FORBIDDEN',
          message: `Role "${access.data.role}" cannot delete calendar events in "${access.data.email}"`,
        })
      }

      const sp = new URLSearchParams({href: query.href, ...(query.etag ? {etag: query.etag} : {})})
      return proxyAccountDOJson<{deleted: true}, typeof c>(c, c.env, access.data.email, principal.email, `/calendar/events?${sp.toString()}`, {
        method: 'DELETE',
      })
    },
  )

app.get('/api/accounts/:account/messages/:uid/attachments/:index', async c => {
  const config = c.get('config')
  const principal = c.get('principal')
  const accountParam = decodeURIComponent(c.req.param('account'))
  const uid = Number.parseInt(c.req.param('uid'), 10)
  const index = Number.parseInt(c.req.param('index'), 10)
  const folder = c.req.query('folder') ?? 'INBOX'

  const access = resolveAccountAccess(config, principal.email, accountParam)
  if (!access.ok) {
    return respondError(access.error)
  }

  const sp = new URLSearchParams({folder, uid: String(uid), index: String(index)})
  return callAccountDO(c.env, access.data.email, principal.email, `/attachment?${sp.toString()}`)
})

app.get('/ws/accounts/:account', async c => {
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') {
    return respondError({code: 'VALIDATION_ERROR', message: 'Expected WebSocket upgrade'})
  }

  const cfgRes = parseWorkflareConfig(c.env.WORKFLARE_CONFIG)
  if (!cfgRes.ok) {
    return respondError(cfgRes.error)
  }
  const authRes = await authenticateRequest(c.req.raw, c.env, cfgRes.data)
  if (!authRes.ok) {
    return respondError(authRes.error)
  }

  const accountParam = decodeURIComponent(c.req.param('account'))
  const access = resolveAccountAccess(cfgRes.data, authRes.data.email, accountParam)
  if (!access.ok) {
    return respondError(access.error)
  }

  const stub = getAccountStub(c.env, access.data.email)
  const wsHeaders = new Headers(c.req.raw.headers)
  wsHeaders.set('x-account-email', access.data.email)
  wsHeaders.set('x-actor-email', authRes.data.email)
  return stub.fetch(new Request('https://account.internal/ws', {headers: wsHeaders}))
})

export type ApiAppType = typeof apiRoutes

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/health' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) {
      return app.fetch(request, env, ctx)
    }
    return env.ASSETS.fetch(request)
  },
}

export {AccountDO}
