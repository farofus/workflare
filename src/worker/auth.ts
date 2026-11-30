import {createRemoteJWKSet, jwtVerify} from 'jose'
import {z} from 'zod'

import {normalizeEmail, type WorkflareConfig} from '@/shared/config'
import {createLogger} from '@/shared/logger'
import {err, ok, type Result} from '@/shared/result'
import type {WorkerEnv} from '@/worker/env'

const log = createLogger('auth')
const EmailSchema = z.email()

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

export interface AuthenticatedPrincipal {
  email: string
  mode: 'cloudflare-access' | 'dev-bypass'
}

function getJwksForTeam(teamDomain: string): ReturnType<typeof createRemoteJWKSet> {
  const cleanDomain = teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '')
  const existing = jwksCache.get(cleanDomain)
  if (existing) {
    return existing
  }
  const jwks = createRemoteJWKSet(new URL(`https://${cleanDomain}/cdn-cgi/access/certs`))
  jwksCache.set(cleanDomain, jwks)
  return jwks
}

function extractCookieToken(cookieHeader: string | null, cookieName: string): string | undefined {
  if (!cookieHeader) {
    return undefined
  }
  for (const part of cookieHeader.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=')
    if (rawKey === cookieName && rest.length > 0) {
      return rest.join('=')
    }
  }
  return undefined
}

export async function authenticateRequest(request: Request, env: WorkerEnv, config: WorkflareConfig): Promise<Result<AuthenticatedPrincipal>> {
  const cfAud = env.CF_ACCESS_AUD?.trim()
  const cfTeam = env.CF_ACCESS_TEAM_DOMAIN?.trim()

  if (cfAud && cfAud.length > 0) {
    if (!cfTeam || cfTeam.length === 0) {
      return err('CONFIG_ERROR', 'CF_ACCESS_TEAM_DOMAIN must be set when CF_ACCESS_AUD is configured')
    }

    const token = request.headers.get('cf-access-jwt-assertion') ?? extractCookieToken(request.headers.get('cookie'), 'CF_Authorization')

    if (!token) {
      return err('UNAUTHORIZED', 'Missing Cloudflare Access assertion token')
    }

    const cleanDomain = cfTeam.replace(/^https?:\/\//, '').replace(/\/+$/, '')
    try {
      const jwks = getJwksForTeam(cleanDomain)
      const verified = await jwtVerify(token, jwks, {
        issuer: `https://${cleanDomain}`,
        audience: cfAud,
      })
      const parsedEmail = EmailSchema.safeParse(verified.payload.email)
      if (!parsedEmail.success) {
        return err('UNAUTHORIZED', 'Cloudflare Access token did not include a valid email claim')
      }
      const normalized = normalizeEmail(parsedEmail.data)
      if (config.users[normalized] === undefined) {
        return err('FORBIDDEN', `User "${normalized}" is not authorized in WORKFLARE_CONFIG`)
      }
      return ok({email: normalized, mode: 'cloudflare-access'})
    } catch (cause) {
      log.warn('Cloudflare Access JWT verification failed', {
        reason: cause instanceof Error ? cause.message : String(cause),
      })
      return err('UNAUTHORIZED', 'Invalid or expired Cloudflare Access token')
    }
  }

  if (env.ENVIRONMENT !== 'development') {
    return err('CONFIG_ERROR', 'CF_ACCESS_AUD must be configured outside local development')
  }

  const url = new URL(request.url)
  const requestedDevUser = request.headers.get('x-dev-user') ?? url.searchParams.get('devUser') ?? env.DEV_ACCESS_EMAIL

  const parsedDevEmail = EmailSchema.safeParse(requestedDevUser?.trim())
  if (!parsedDevEmail.success) {
    return err('UNAUTHORIZED', 'No valid DEV_ACCESS_EMAIL configured for local development')
  }

  const normalizedDev = normalizeEmail(parsedDevEmail.data)
  if (config.users[normalizedDev] === undefined) {
    return err('FORBIDDEN', `User "${normalizedDev}" is not granted any accounts in WORKFLARE_CONFIG`)
  }

  return ok({email: normalizedDev, mode: 'dev-bypass'})
}
