import {exportJWK, generateKeyPair, SignJWT} from 'jose'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {parseWorkflareConfig} from '@/shared/config'
import type {Result} from '@/shared/result'
import {authenticateRequest} from '@/worker/auth'
import type {WorkerEnv} from '@/worker/env'

function unwrapOk<T, E>(res: Result<T, E>): T {
  if (!res.ok) {
    throw new Error(`Expected OkResult, got ErrResult: ${JSON.stringify(res.error)}`)
  }
  return res.data
}

function unwrapErr<T, E>(res: Result<T, E>): E {
  if (res.ok) {
    throw new Error('Expected ErrResult, got OkResult')
  }
  return res.error
}

const TEST_CONFIG_RAW = JSON.stringify({
  servers: {
    migadu: {
      imap: {host: 'imap.migadu.com', port: 993, tls: true},
      smtp: {host: 'smtp.migadu.com', port: 465, tls: true},
    },
  },
  accounts: {
    'alice@example.com': {
      server: 'migadu',
      password: 'pw',
      displayName: 'Alice',
    },
  },
  users: {
    'alice@example.org': {
      'alice@example.com': 'admin',
    },
  },
})

function makeDummyEnv(overrides: Partial<WorkerEnv>): WorkerEnv {
  return {
    ASSETS: {fetch: async () => new Response('ok')} as unknown as Fetcher,
    ACCOUNT_DO: {} as unknown as DurableObjectNamespace,
    WORKFLARE_CONFIG: TEST_CONFIG_RAW,
    ...overrides,
  }
}

describe('Zero Trust authentication & dev-bypass lockdown', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('verifies a valid RS256 Cloudflare Access JWT against team JWKS', async () => {
    const config = unwrapOk(parseWorkflareConfig(TEST_CONFIG_RAW))

    const {publicKey, privateKey} = await generateKeyPair('RS256')
    const publicJwk = await exportJWK(publicKey)
    publicJwk.kid = 'test-kid-1'
    publicJwk.alg = 'RS256'
    publicJwk.use = 'sig'

    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === 'https://acme.cloudflareaccess.com/cdn-cgi/access/certs') {
        return Response.json({keys: [publicJwk]})
      }
      return new Response('not found', {status: 404})
    })

    const jwt = await new SignJWT({email: 'Alice@Example.org'})
      .setProtectedHeader({alg: 'RS256', kid: 'test-kid-1'})
      .setIssuer('https://acme.cloudflareaccess.com')
      .setAudience('test-aud-123')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey)

    const env = makeDummyEnv({
      ENVIRONMENT: 'production',
      CF_ACCESS_TEAM_DOMAIN: 'acme.cloudflareaccess.com',
      CF_ACCESS_AUD: 'test-aud-123',
      DEV_ACCESS_EMAIL: 'attacker@example.org',
    })

    const req = new Request('https://mail.acme.com/api/session', {
      headers: {'Cf-Access-Jwt-Assertion': jwt},
    })

    const principal = unwrapOk(await authenticateRequest(req, env, config))
    expect(principal.email).toBe('alice@example.org')
    expect(principal.mode).toBe('cloudflare-access')
  })

  it('blocks dev-bypass unconditionally whenever CF_ACCESS_AUD is set', async () => {
    const config = unwrapOk(parseWorkflareConfig(TEST_CONFIG_RAW))

    const env = makeDummyEnv({
      ENVIRONMENT: 'development',
      CF_ACCESS_TEAM_DOMAIN: 'acme.cloudflareaccess.com',
      CF_ACCESS_AUD: 'prod-aud',
      DEV_ACCESS_EMAIL: 'alice@example.org',
    })

    const req = new Request('http://localhost:3120/api/session', {
      headers: {'x-dev-user': 'alice@example.org'},
    })

    const error = unwrapErr(await authenticateRequest(req, env, config))
    expect(error.code).toBe('UNAUTHORIZED')
  })

  it('allows DEV_ACCESS_EMAIL in local development when CF_ACCESS_AUD is unset', async () => {
    const config = unwrapOk(parseWorkflareConfig(TEST_CONFIG_RAW))

    const env = makeDummyEnv({
      ENVIRONMENT: 'development',
      DEV_ACCESS_EMAIL: 'alice@example.org',
    })

    const principal = unwrapOk(await authenticateRequest(new Request('http://localhost:3120/api/session'), env, config))
    expect(principal.mode).toBe('dev-bypass')
    expect(principal.email).toBe('alice@example.org')
  })
})
