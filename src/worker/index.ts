import {Hono} from 'hono'

import {
  canDeletePermanently,
  canMutateMail,
  parseWorkflareConfig,
  resolveAccountAccess,
  resolveSenderIdentity,
  resolveUserAccounts,
  type WorkflareConfig,
} from '@/shared/config'
import {statusForError, type AppError} from '@/shared/result'
import {MessageListQuerySchema, MutateMessageSchema, SendMailSchema, type FolderSummary, type MessageSummary, type SessionInfo} from '@/shared/types'
import {AccountDO} from '@/worker/account-do'
import {authenticateRequest, type AuthenticatedPrincipal} from '@/worker/auth'
import type {WorkerEnv} from '@/worker/env'

interface AppVariables {
  config: WorkflareConfig
  principal: AuthenticatedPrincipal
}

const app = new Hono<{Bindings: WorkerEnv; Variables: AppVariables}>()

function respondError(error: AppError): Response {
  return Response.json({ok: false, error}, {status: statusForError(error.code)})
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

app.get('/api/session', c => {
  const config = c.get('config')
  const principal = c.get('principal')
  const accounts = resolveUserAccounts(config, principal.email)

  const session: SessionInfo = {
    userEmail: principal.email,
    authMode: principal.mode,
    ...(principal.mode === 'dev-bypass' ? {devSwitchableUsers: Object.keys(config.users)} : {}),
    accounts,
  }
  return c.json({ok: true, data: session})
})

app.get('/api/accounts/:account/folders', async c => {
  const config = c.get('config')
  const principal = c.get('principal')
  const accountParam = decodeURIComponent(c.req.param('account'))

  const access = resolveAccountAccess(config, principal.email, accountParam)
  if (!access.ok) {
    return respondError(access.error)
  }

  const sync = c.req.query('sync') === 'true' ? '?sync=true' : ''
  const doRes = await callAccountDO(c.env, access.data.email, principal.email, `/folders${sync}`)
  const body = (await doRes.json()) as {
    ok: boolean
    data?: {folders: FolderSummary[]; lastSyncedAt?: number}
    error?: AppError
  }
  if (!body.ok || !body.data) {
    return Response.json(body, {status: doRes.status})
  }

  return c.json({
    ok: true,
    data: {
      accountEmail: access.data.email,
      role: access.data.role,
      folders: body.data.folders,
      ...(body.data.lastSyncedAt ? {lastSyncedAt: body.data.lastSyncedAt} : {}),
    },
  })
})

app.get('/api/messages', async c => {
  const config = c.get('config')
  const principal = c.get('principal')
  const parsedQuery = MessageListQuerySchema.safeParse(c.req.query())
  if (!parsedQuery.success) {
    return respondError({
      code: 'VALIDATION_ERROR',
      message: 'Invalid message query parameters',
      details: {issues: parsedQuery.error.issues},
    })
  }

  const query = parsedQuery.data
  const syncFlag = c.req.query('sync') === 'true'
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

    return c.json({
      ok: true,
      data: {
        messages: merged,
        syncedAt: Date.now(),
      },
    })
  }

  const access = resolveAccountAccess(config, principal.email, query.account)
  if (!access.ok) {
    return respondError(access.error)
  }

  return callAccountDO(c.env, access.data.email, principal.email, buildDoSearch(query.folder))
})

app.get('/api/accounts/:account/messages/:uid', async c => {
  const config = c.get('config')
  const principal = c.get('principal')
  const accountParam = decodeURIComponent(c.req.param('account'))
  const uid = Number.parseInt(c.req.param('uid'), 10)
  const folder = c.req.query('folder') ?? 'INBOX'

  if (!Number.isFinite(uid) || uid <= 0) {
    return respondError({code: 'VALIDATION_ERROR', message: 'Invalid message UID'})
  }

  const access = resolveAccountAccess(config, principal.email, accountParam)
  if (!access.ok) {
    return respondError(access.error)
  }

  const sp = new URLSearchParams({folder, uid: String(uid)})
  return callAccountDO(c.env, access.data.email, principal.email, `/message?${sp.toString()}`)
})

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

app.post('/api/accounts/:account/sync', async c => {
  const config = c.get('config')
  const principal = c.get('principal')
  const accountParam = decodeURIComponent(c.req.param('account'))
  const access = resolveAccountAccess(config, principal.email, accountParam)
  if (!access.ok) {
    return respondError(access.error)
  }

  const bodyText = await c.req.text()
  return callAccountDO(c.env, access.data.email, principal.email, '/sync', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: bodyText || '{}',
  })
})

app.post('/api/accounts/:account/mutate', async c => {
  const config = c.get('config')
  const principal = c.get('principal')
  const accountParam = decodeURIComponent(c.req.param('account'))
  const access = resolveAccountAccess(config, principal.email, accountParam)
  if (!access.ok) {
    return respondError(access.error)
  }

  const rawJson = await c.req.json().catch(() => undefined)
  const parsed = MutateMessageSchema.safeParse(rawJson)
  if (!parsed.success) {
    return respondError({
      code: 'VALIDATION_ERROR',
      message: 'Invalid mutation payload',
      details: {issues: parsed.error.issues},
    })
  }

  if (parsed.data.action === 'deletePermanent') {
    if (!canDeletePermanently(access.data.role)) {
      return respondError({
        code: 'FORBIDDEN',
        message: `Role "${access.data.role}" cannot permanently delete messages in "${access.data.email}"`,
      })
    }
  } else if (!canMutateMail(access.data.role)) {
    return respondError({
      code: 'FORBIDDEN',
      message: `Role "${access.data.role}" has read-only access to "${access.data.email}"`,
    })
  }

  return callAccountDO(c.env, access.data.email, principal.email, '/mutate', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(parsed.data),
  })
})

app.post('/api/send', async c => {
  const config = c.get('config')
  const principal = c.get('principal')
  const rawJson = await c.req.json().catch(() => undefined)
  const parsed = SendMailSchema.safeParse(rawJson)
  if (!parsed.success) {
    return respondError({
      code: 'VALIDATION_ERROR',
      message: 'Invalid outbound message payload',
      details: {issues: parsed.error.issues},
    })
  }

  const access = resolveAccountAccess(config, principal.email, parsed.data.accountEmail)
  if (!access.ok) {
    return respondError(access.error)
  }

  const senderRes = resolveSenderIdentity(access.data, parsed.data.fromEmail)
  if (!senderRes.ok) {
    return respondError(senderRes.error)
  }

  return callAccountDO(c.env, access.data.email, principal.email, '/send', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      input: parsed.data,
      senderEmail: senderRes.data.email,
      senderName: senderRes.data.displayName,
    }),
  })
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
