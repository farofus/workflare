import {parseWorkflareConfig} from '@/shared/config'
import {createLogger} from '@/shared/logger'
import {buildMimeMessage} from '@/worker/protocols/mime'
import {sendSmtpMail} from '@/worker/protocols/smtp'

const log = createLogger('devx-seed')

// Stalwart 1.x is managed over JMAP: every object type has its own `x:<Type>/get` and `x:<Type>/set`.
const JMAP_USING = ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap']

interface NamedObject {
  id: string
  name: string
  domainId?: string
}

interface AccountSeed {
  email: string
  displayName: string
  password: string
  aliases: string[]
}

type MethodResult = Record<string, unknown>

async function jmapCall(baseUrl: string, authHeader: string, method: string, args: unknown): Promise<MethodResult> {
  const res = await fetch(`${baseUrl}/jmap`, {
    method: 'POST',
    headers: {Authorization: authHeader, 'Content-Type': 'application/json'},
    body: JSON.stringify({using: JMAP_USING, methodCalls: [[method, args, 'c']]}),
  })
  if (!res.ok) {
    throw new Error(`Stalwart ${method} failed (${res.status}): ${await res.text()}`)
  }
  const json = (await res.json()) as {methodResponses: [string, MethodResult, string][]}
  const [name, result] = json.methodResponses[0] ?? ['error', {}]
  if (name === 'error') {
    throw new Error(`Stalwart ${method} failed: ${JSON.stringify(result)}`)
  }
  return result
}

async function listObjects(baseUrl: string, authHeader: string, type: string): Promise<NamedObject[]> {
  const result = await jmapCall(baseUrl, authHeader, `x:${type}/get`, {ids: null, properties: ['name', 'domainId']})
  return (result.list ?? []) as NamedObject[]
}

async function createObject(baseUrl: string, authHeader: string, type: string, value: unknown): Promise<string> {
  const result = await jmapCall(baseUrl, authHeader, `x:${type}/set`, {create: {new: value}})
  const created = (result.created as Record<string, {id: string}> | null | undefined)?.new
  if (!created) {
    throw new Error(`Stalwart refused the new ${type}: ${JSON.stringify(result.notCreated)}`)
  }
  return created.id
}

async function waitForStalwart(baseUrl: string, authHeader: string): Promise<void> {
  for (let attempt = 1; attempt <= 60; attempt += 1) {
    try {
      // The plain-text listeners exist only after the container's first-start configuration, which ends in a restart.
      const listeners = await listObjects(baseUrl, authHeader, 'NetworkListener')
      if (listeners.some(listener => listener.name === 'submission')) {
        return
      }
    } catch {
      // Retry while the container boots
    }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  throw new Error(`Stalwart HTTP API at ${baseUrl} did not become ready in time`)
}

function splitAddress(email: string): {local: string; domain: string} {
  const at = email.lastIndexOf('@')
  return {local: email.slice(0, at), domain: email.slice(at + 1)}
}

/** Creates the domains and accounts that are missing; returns how many accounts were created. */
async function ensureAccounts(baseUrl: string, authHeader: string, seeds: AccountSeed[]): Promise<number> {
  const domainIds = new Map((await listObjects(baseUrl, authHeader, 'Domain')).map(domain => [domain.name, domain.id]))
  const domainIdFor = async (domain: string): Promise<string> => {
    let id = domainIds.get(domain)
    if (id === undefined) {
      id = await createObject(baseUrl, authHeader, 'Domain', {name: domain, description: 'Workflare local test domain'})
      domainIds.set(domain, id)
    }
    return id
  }

  const existing = await listObjects(baseUrl, authHeader, 'Account')
  let created = 0
  for (const seed of seeds) {
    // The account name is the local part; Stalwart builds the login from name + domain, so Workflare signs in to IMAP, SMTP, and DAV
    // with the full e-mail address, like Migadu.
    const {local, domain} = splitAddress(seed.email)
    const domainId = await domainIdFor(domain)
    if (existing.some(account => account.name === local && account.domainId === domainId)) continue

    const aliases: Record<string, {name: string; domainId: string}> = {}
    for (const [index, alias] of seed.aliases.entries()) {
      const address = splitAddress(alias)
      aliases[String(index)] = {name: address.local, domainId: await domainIdFor(address.domain)}
    }
    await createObject(baseUrl, authHeader, 'Account', {
      '@type': 'User',
      name: local,
      domainId,
      description: seed.displayName,
      credentials: {'0': {'@type': 'Password', secret: seed.password}},
      aliases,
    })
    created += 1
  }
  return created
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

  const seeds: AccountSeed[] = Object.entries(config.accounts)
    .filter(([, account]) => account.server === 'local')
    .map(([email, account]) => ({
      email,
      displayName: account.displayName,
      password: account.password,
      aliases: account.identities.map(identity => identity.email),
    }))
  const newlyCreatedCount = await ensureAccounts(baseUrl, authHeader, seeds)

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
