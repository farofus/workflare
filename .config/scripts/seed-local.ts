import {parseWorkflareConfig} from '@/shared/config'
import {createLogger} from '@/shared/logger'
import {buildMimeMessage} from '@/worker/protocols/mime'
import {sendSmtpMail} from '@/worker/protocols/smtp'

const log = createLogger('devx-seed')

interface PrincipalPayload {
  type: 'domain' | 'individual'
  name: string
  description?: string
  secrets?: string[]
  emails?: string[]
  roles?: string[]
}

async function stalwartRequest(baseUrl: string, authHeader: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: authHeader,
      ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
    },
    ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
  })
}

async function waitForStalwart(baseUrl: string, authHeader: string): Promise<void> {
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    try {
      const res = await stalwartRequest(baseUrl, authHeader, 'GET', '/api/principal?limit=1')
      if (res.ok) {
        return
      }
    } catch {
      // Retry while container boots
    }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  throw new Error(`Stalwart HTTP API at ${baseUrl} did not become ready in time`)
}

async function ensurePrincipal(baseUrl: string, authHeader: string, payload: PrincipalPayload): Promise<boolean> {
  const existing = await stalwartRequest(baseUrl, authHeader, 'GET', `/api/principal/${encodeURIComponent(payload.name)}`)
  if (existing.ok) {
    const json = (await existing.json()) as {data?: unknown}
    if (json.data) {
      return false
    }
  }
  const res = await stalwartRequest(baseUrl, authHeader, 'POST', '/api/principal', payload)
  if (!res.ok && res.status !== 409) {
    const text = await res.text()
    throw new Error(`Failed creating Stalwart principal ${payload.name} (${res.status}): ${text}`)
  }
  return true
}

async function main(): Promise<void> {
  const baseUrl = (process.env.STALWART_HTTP_ENDPOINT ?? 'http://127.0.0.1:3880').replace(/\/+$/, '')
  const adminUser = process.env.STALWART_ADMIN_USER ?? 'admin'
  const adminSecret = process.env.STALWART_ADMIN_SECRET ?? 'workflare-local-admin-0001'
  const authHeader = `Basic ${Buffer.from(`${adminUser}:${adminSecret}`, 'utf8').toString('base64')}`

  const cfgRes = parseWorkflareConfig(process.env.WORKFLARE_CONFIG)
  if (!cfgRes.ok) {
    throw new Error(`Invalid WORKFLARE_CONFIG: ${cfgRes.error.message}`)
  }
  const config = cfgRes.data

  const hasLocalServer = config.servers.local !== undefined
  if (!hasLocalServer) {
    log.info('No "local" server in WORKFLARE_CONFIG (likely pointing at real Migadu) — skipping Stalwart seed')
    return
  }

  log.info('Waiting for local Stalwart server...', {baseUrl})
  await waitForStalwart(baseUrl, authHeader)

  await ensurePrincipal(baseUrl, authHeader, {
    type: 'domain',
    name: 'workflare.test',
    description: 'Workflare local test domain',
  })

  let newlyCreatedCount = 0
  for (const [email, account] of Object.entries(config.accounts)) {
    if (account.server !== 'local') continue
    const localPart = email.split('@')[0] ?? email
    const emails = [email, ...account.identities.map(id => id.email)]
    const created = await ensurePrincipal(baseUrl, authHeader, {
      type: 'individual',
      name: localPart,
      description: account.displayName,
      secrets: [account.password],
      emails,
      roles: ['user'],
    })
    if (created) {
      newlyCreatedCount += 1
    }
  }

  if (newlyCreatedCount === 0) {
    log.info('Local Stalwart accounts already seeded — skipping sample messages')
    return
  }

  const localServer = config.servers.local
  const alice = config.accounts['alice@workflare.test']
  const bob = config.accounts['bob@workflare.test']
  if (!localServer || !alice || !bob) {
    return
  }

  const samples = [
    {
      authEmail: 'bob@workflare.test',
      authPass: bob.password,
      from: {email: 'bob@workflare.test', displayName: 'Bob Chen'},
      to: ['alice@workflare.test'],
      subject: 'Welcome to Workflare on Cloudflare Workers',
      textBody:
        'Hey Alice!\n\nOur new multi-user IMAP/SMTP workspace is live behind Cloudflare Zero Trust.\nTry pressing J/K to navigate, E to archive, or switch users in the bottom-left dev menu!',
      htmlBody:
        '<p>Hey <strong>Alice</strong>!</p><p>Our new multi-user IMAP/SMTP workspace is live behind <strong>Cloudflare Zero Trust</strong>.</p><ul><li><code>AccountDO</code> per mailbox with embedded SQLite + FTS5</li><li>N:N shared accounts configured via OpenTofu secret</li><li>Tracking pixels blocked by default: <img src="https://example.com/pixel.gif" alt="tracker" /></li></ul>',
    },
    {
      authEmail: 'bob@workflare.test',
      authPass: bob.password,
      from: {email: 'bob@workflare.test', displayName: 'Bob Chen'},
      to: ['hello@workflare.test'],
      subject: 'Customer question: custom domain DNS setup',
      textBody: 'Hi Support Team,\n\nCan someone confirm whether MX records stay pointed at Migadu when deploying Workflare?\n\nThanks!',
    },
    {
      authEmail: 'bob@workflare.test',
      authPass: bob.password,
      from: {email: 'bob@workflare.test', displayName: 'Bob Chen'},
      to: ['billing@workflare.test'],
      subject: 'Invoice #2026-11 — Migadu & Cloudflare Workers',
      textBody:
        'Attached summary for November infrastructure billing.\nNote: Alice has viewer (read-only) access to billing@workflare.test, while Bob has admin access.',
    },
  ]

  for (const sample of samples) {
    const built = buildMimeMessage({
      from: sample.from,
      to: sample.to,
      cc: [],
      subject: sample.subject,
      textBody: sample.textBody,
      ...(sample.htmlBody ? {htmlBody: sample.htmlBody} : {}),
    })
    const res = await sendSmtpMail({
      endpoint: localServer.smtp,
      username: sample.authEmail,
      password: sample.authPass,
      envelopeFrom: sample.from.email,
      recipients: sample.to,
      rawMime: built.raw,
    })
    if (!res.ok) {
      log.warn('Sample email seed failed', {subject: sample.subject, error: res.error})
    }
  }

  log.info('Seeded local Stalwart accounts and sample emails', {newlyCreatedCount})
}

await main()
