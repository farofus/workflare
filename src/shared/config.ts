import {z} from 'zod'

import {err, ok, type Result} from '@/shared/result'

export const SupportedLocaleSchema = z.enum(['en', 'pt', 'es'])
export type SupportedLocale = z.infer<typeof SupportedLocaleSchema>

export const ConfigLocaleSchema = z.enum(['en', 'en-US', 'pt', 'pt-BR', 'es', 'es-ES', 'es-419'])
export type ConfigLocale = z.infer<typeof ConfigLocaleSchema>

export function normalizeSupportedLocale(raw: string | undefined): SupportedLocale | undefined {
  if (!raw) return undefined
  const prefix = raw.trim().toLowerCase().split(/[-_]/)[0]
  const parsed = SupportedLocaleSchema.safeParse(prefix)
  return parsed.success ? parsed.data : undefined
}

export const AccountRoleSchema = z.enum(['admin', 'member', 'viewer'])
export type AccountRole = z.infer<typeof AccountRoleSchema>

export const EndpointConfigSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  tls: z.boolean().default(true),
})
export type EndpointConfig = z.infer<typeof EndpointConfigSchema>

export const DavConfigSchema = z.object({
  url: z.url(),
})
export type DavConfig = z.infer<typeof DavConfigSchema>

export const ServerConfigSchema = z.object({
  imap: EndpointConfigSchema,
  smtp: EndpointConfigSchema,
  dav: DavConfigSchema.optional(),
})
export type ServerConfig = z.infer<typeof ServerConfigSchema>

export const SenderIdentitySchema = z.object({
  email: z.email(),
  displayName: z.string().min(1),
})
export type SenderIdentity = z.infer<typeof SenderIdentitySchema>

export const AccountConfigSchema = z.object({
  server: z.string().min(1),
  password: z.string().min(1),
  displayName: z.string().min(1),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#e06d53'),
  identities: z.array(SenderIdentitySchema).default([]),
})
export type AccountConfig = z.infer<typeof AccountConfigSchema>

export const WorkflareConfigSchema = z
  .object({
    defaultLocale: ConfigLocaleSchema.optional(),
    servers: z.record(z.string().min(1), ServerConfigSchema),
    accounts: z.record(z.email(), AccountConfigSchema),
    users: z.record(z.email(), z.record(z.email(), AccountRoleSchema)),
  })
  .superRefine((cfg, ctx) => {
    for (const [accountEmail, account] of Object.entries(cfg.accounts)) {
      if (cfg.servers[account.server] === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['accounts', accountEmail, 'server'],
          message: `Account "${accountEmail}" references unknown server "${account.server}"`,
        })
      }
    }
    for (const [userEmail, grants] of Object.entries(cfg.users)) {
      for (const accountEmail of Object.keys(grants)) {
        if (cfg.accounts[accountEmail] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['users', userEmail, accountEmail],
            message: `User "${userEmail}" grant references unknown account "${accountEmail}"`,
          })
        }
      }
    }
  })

export type WorkflareConfig = z.infer<typeof WorkflareConfigSchema>

export interface AccessibleAccountSummary {
  email: string
  displayName: string
  color: string
  role: AccountRole
  isShared: boolean
  hasDav: boolean
  identities: SenderIdentity[]
}

export interface ResolvedAccountContext {
  email: string
  role: AccountRole
  account: AccountConfig
  server: ServerConfig
}

let cachedRaw: string | undefined
let cachedConfig: WorkflareConfig | undefined

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function parseWorkflareConfig(rawJson: string | undefined): Result<WorkflareConfig> {
  if (!rawJson || rawJson.trim().length === 0) {
    return err('CONFIG_ERROR', 'WORKFLARE_CONFIG secret is empty or unset')
  }
  if (rawJson === cachedRaw && cachedConfig !== undefined) {
    return ok(cachedConfig)
  }

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(rawJson)
  } catch (cause) {
    return err('CONFIG_ERROR', 'WORKFLARE_CONFIG is not valid JSON', {
      reason: cause instanceof Error ? cause.message : String(cause),
    })
  }

  const normalized = normalizeRawConfigEmails(parsedJson)
  const validated = WorkflareConfigSchema.safeParse(normalized)
  if (!validated.success) {
    return err('CONFIG_ERROR', 'WORKFLARE_CONFIG failed schema validation', {
      issues: validated.error.issues.map(i => ({path: i.path.join('.'), message: i.message})),
    })
  }

  cachedRaw = rawJson
  cachedConfig = validated.data
  return ok(validated.data)
}

function normalizeRawConfigEmails(input: unknown): unknown {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return input
  }
  const obj = input as Record<string, unknown>
  const accountsRaw = obj.accounts
  const usersRaw = obj.users

  const normalizedAccounts: Record<string, unknown> = {}
  if (accountsRaw !== null && typeof accountsRaw === 'object' && !Array.isArray(accountsRaw)) {
    for (const [k, v] of Object.entries(accountsRaw)) {
      normalizedAccounts[normalizeEmail(k)] = v
    }
  }

  const normalizedUsers: Record<string, unknown> = {}
  if (usersRaw !== null && typeof usersRaw === 'object' && !Array.isArray(usersRaw)) {
    for (const [uKey, grants] of Object.entries(usersRaw)) {
      if (grants !== null && typeof grants === 'object' && !Array.isArray(grants)) {
        const normalizedGrants: Record<string, unknown> = {}
        for (const [aKey, role] of Object.entries(grants)) {
          normalizedGrants[normalizeEmail(aKey)] = role
        }
        normalizedUsers[normalizeEmail(uKey)] = normalizedGrants
      } else {
        normalizedUsers[normalizeEmail(uKey)] = grants
      }
    }
  }

  return {
    ...obj,
    ...(accountsRaw !== undefined ? {accounts: normalizedAccounts} : {}),
    ...(usersRaw !== undefined ? {users: normalizedUsers} : {}),
  }
}

export function countUsersForAccount(config: WorkflareConfig, accountEmail: string): number {
  const target = normalizeEmail(accountEmail)
  let count = 0
  for (const grants of Object.values(config.users)) {
    if (grants[target] !== undefined) {
      count += 1
    }
  }
  return count
}

export function resolveUserAccounts(config: WorkflareConfig, userEmail: string): AccessibleAccountSummary[] {
  const grants = config.users[normalizeEmail(userEmail)]
  if (!grants) {
    return []
  }

  const summaries: AccessibleAccountSummary[] = []
  for (const [accountEmail, role] of Object.entries(grants)) {
    const account = config.accounts[accountEmail]
    if (!account) {
      continue
    }
    const server = config.servers[account.server]
    const primaryIdentity: SenderIdentity = {
      email: accountEmail,
      displayName: account.displayName,
    }
    const extraIdentities = account.identities.map(id => ({
      email: normalizeEmail(id.email),
      displayName: id.displayName,
    }))
    summaries.push({
      email: accountEmail,
      displayName: account.displayName,
      color: account.color,
      role,
      isShared: countUsersForAccount(config, accountEmail) > 1,
      hasDav: server?.dav !== undefined,
      identities: [primaryIdentity, ...extraIdentities],
    })
  }
  return summaries
}

export function resolveAccountAccess(config: WorkflareConfig, userEmail: string, accountEmail: string): Result<ResolvedAccountContext> {
  const normalizedUser = normalizeEmail(userEmail)
  const normalizedAccount = normalizeEmail(accountEmail)
  const grants = config.users[normalizedUser]
  const role = grants?.[normalizedAccount]

  if (!role) {
    return err('FORBIDDEN', `User "${normalizedUser}" does not have access to "${normalizedAccount}"`)
  }

  const account = config.accounts[normalizedAccount]
  if (!account) {
    return err('NOT_FOUND', `Account "${normalizedAccount}" is not configured`)
  }

  const server = config.servers[account.server]
  if (!server) {
    return err('CONFIG_ERROR', `Server "${account.server}" is missing for "${normalizedAccount}"`)
  }

  return ok({
    email: normalizedAccount,
    role,
    account,
    server,
  })
}

export function canMutateMail(role: AccountRole): boolean {
  return role === 'admin' || role === 'member'
}

export function canDeletePermanently(role: AccountRole): boolean {
  return role === 'admin'
}

export function resolveSenderIdentity(ctx: ResolvedAccountContext, requestedFromEmail?: string): Result<SenderIdentity> {
  if (!canMutateMail(ctx.role)) {
    return err('FORBIDDEN', `Role "${ctx.role}" cannot send mail from "${ctx.email}"`)
  }
  const targetFrom = requestedFromEmail ? normalizeEmail(requestedFromEmail) : ctx.email
  if (targetFrom === ctx.email) {
    return ok({email: ctx.email, displayName: ctx.account.displayName})
  }
  const match = ctx.account.identities.find(id => normalizeEmail(id.email) === targetFrom)
  if (!match) {
    return err('FORBIDDEN', `Sender identity "${targetFrom}" is not permitted for account "${ctx.email}"`)
  }
  return ok({email: normalizeEmail(match.email), displayName: match.displayName})
}
