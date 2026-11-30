import {describe, expect, it} from 'vitest'

import {canDeletePermanently, canMutateMail, parseWorkflareConfig, resolveAccountAccess, resolveSenderIdentity, resolveUserAccounts} from '@/shared/config'
import type {Result} from '@/shared/result'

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

const SAMPLE_CONFIG = JSON.stringify({
  servers: {
    migadu: {
      imap: {host: 'imap.migadu.com', port: 993, tls: true},
      smtp: {host: 'smtp.migadu.com', port: 465, tls: true},
      dav: {url: 'https://cdav.migadu.com'},
    },
  },
  accounts: {
    'Alice@Domain.com': {
      server: 'migadu',
      password: 'secret-alice-password',
      displayName: 'Alice',
      color: '#e06d53',
      identities: [{email: 'Hi@Domain.com', displayName: 'Alice Alias'}],
    },
    'hello@domain.com': {
      server: 'migadu',
      password: 'secret-hello-password',
      displayName: 'Shared Support',
      color: '#3b82f6',
      identities: [],
    },
    'billing@domain.com': {
      server: 'migadu',
      password: 'secret-billing-password',
      displayName: 'Billing',
      color: '#10b981',
      identities: [],
    },
  },
  users: {
    'Alice.Login@Gmail.com': {
      'alice@domain.com': 'admin',
      'hello@domain.com': 'member',
      'billing@domain.com': 'viewer',
    },
    'bob.login@gmail.com': {
      'hello@domain.com': 'admin',
    },
  },
})

describe('WORKFLARE_CONFIG schema & N:N ACL', () => {
  it('normalizes email casing and resolves N:N user accounts with shared flags', () => {
    const config = unwrapOk(parseWorkflareConfig(SAMPLE_CONFIG))
    const aliceAccounts = resolveUserAccounts(config, 'ALICE.LOGIN@GMAIL.COM')
    expect(aliceAccounts).toHaveLength(3)

    const personal = aliceAccounts.find(a => a.email === 'alice@domain.com')
    expect(personal?.isShared).toBe(false)
    expect(personal?.hasDav).toBe(true)
    expect(personal?.identities.map(i => i.email)).toEqual(['alice@domain.com', 'hi@domain.com'])

    const shared = aliceAccounts.find(a => a.email === 'hello@domain.com')
    expect(shared?.isShared).toBe(true)
    expect(shared?.role).toBe('member')
  })

  it('enforces cross-account isolation and role capabilities', () => {
    const config = unwrapOk(parseWorkflareConfig(SAMPLE_CONFIG))

    const bobDenied = unwrapErr(resolveAccountAccess(config, 'bob.login@gmail.com', 'alice@domain.com'))
    expect(bobDenied.code).toBe('FORBIDDEN')

    const aliceViewer = unwrapOk(resolveAccountAccess(config, 'alice.login@gmail.com', 'billing@domain.com'))
    expect(canMutateMail(aliceViewer.role)).toBe(false)
    expect(canDeletePermanently(aliceViewer.role)).toBe(false)
    expect(resolveSenderIdentity(aliceViewer).ok).toBe(false)

    const alicePersonal = unwrapOk(resolveAccountAccess(config, 'alice.login@gmail.com', 'alice@domain.com'))
    expect(canMutateMail(alicePersonal.role)).toBe(true)
    expect(canDeletePermanently(alicePersonal.role)).toBe(true)
    expect(resolveSenderIdentity(alicePersonal, 'hi@domain.com').ok).toBe(true)
    expect(resolveSenderIdentity(alicePersonal, 'spoof@domain.com').ok).toBe(false)
  })

  it('rejects config referencing unknown server or unknown account', () => {
    const broken = JSON.stringify({
      servers: {},
      accounts: {
        'a@b.com': {server: 'missing', password: 'pw', displayName: 'A'},
      },
      users: {},
    })
    expect(parseWorkflareConfig(broken).ok).toBe(false)
  })
})
