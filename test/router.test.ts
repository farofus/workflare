import {QueryClient} from '@tanstack/react-query'
import {createMemoryHistory} from '@tanstack/react-router'
import {describe, expect, it} from 'vitest'

import {parseMailSearch, parseModuleSearch, resolveActiveAccount} from '@/client/lib/route-schemas'
import {createWorkflareRouter} from '@/client/router'
import type {AccessibleAccountSummary} from '@/shared/config'

const SAMPLE_ACCOUNTS: AccessibleAccountSummary[] = [
  {
    email: 'alice@workflare.local',
    displayName: 'Alice',
    color: '#e06d53',
    role: 'admin',
    isShared: false,
    hasDav: true,
    identities: [{email: 'alice@workflare.local', displayName: 'Alice'}],
  },
  {
    email: 'hello@workflare.local',
    displayName: 'Team Inbox',
    color: '#0ea5e9',
    role: 'member',
    isShared: true,
    hasDav: true,
    identities: [{email: 'hello@workflare.local', displayName: 'Team Inbox'}],
  },
]

describe('TanStack Router search schemas & route tree', () => {
  it('parses mail search params with resilient Zod defaults', () => {
    expect(parseMailSearch({})).toEqual({
      account: 'all',
      folder: 'INBOX',
      starred: false,
      unread: false,
      q: '',
      thread: undefined,
      mode: 'smart',
      layout: 'split',
    })

    expect(
      parseMailSearch({
        account: 'hello@workflare.local',
        folder: 'Archive',
        starred: 'true',
        unread: '0',
        q: 'from:bob has:attachment',
        thread: 'thread-42',
        mode: 'invalid-mode',
        layout: 'list',
      }),
    ).toEqual({
      account: 'hello@workflare.local',
      folder: 'Archive',
      starred: true,
      unread: false,
      q: 'from:bob has:attachment',
      thread: 'thread-42',
      mode: 'smart',
      layout: 'list',
    })

    expect(parseModuleSearch({})).toEqual({account: 'all'})
    expect(parseModuleSearch({account: 'alice@workflare.local'})).toEqual({account: 'alice@workflare.local'})
  })

  it('normalizes selected account against accessible accounts', () => {
    expect(resolveActiveAccount([], 'all')).toBe('all')
    expect(resolveActiveAccount([SAMPLE_ACCOUNTS[0]!], 'all')).toBe('alice@workflare.local')
    expect(resolveActiveAccount(SAMPLE_ACCOUNTS, 'all')).toBe('all')
    expect(resolveActiveAccount(SAMPLE_ACCOUNTS, 'hello@workflare.local')).toBe('hello@workflare.local')
    expect(resolveActiveAccount(SAMPLE_ACCOUNTS, 'unknown@workflare.local')).toBe('all')
  })

  it('builds clean URLs with stripSearchParams and resolves matched route search state', async () => {
    const queryClient = new QueryClient()
    const history = createMemoryHistory({
      initialEntries: ['/mail?account=hello%40workflare.local&starred=true&thread=t-99&folder=INBOX'],
    })
    const router = createWorkflareRouter(queryClient, history)

    const matches = router.matchRoutes(router.state.location)
    expect(matches.map(m => m.routeId)).toEqual(['__root__', '/mail'])
    expect(router.state.location.pathname).toBe('/mail')
    expect(matches[1]?.search).toEqual({
      account: 'hello@workflare.local',
      folder: 'INBOX',
      starred: true,
      unread: false,
      q: '',
      thread: 't-99',
      mode: 'smart',
      layout: 'split',
    })

    const defaultMailLoc = router.buildLocation({
      to: '/mail',
      search: {account: 'all', folder: 'INBOX', starred: false, unread: false, q: '', mode: 'smart', layout: 'split'},
    })
    expect(defaultMailLoc.href).toBe('/mail')

    const filteredMailLoc = router.buildLocation({
      to: '/mail',
      search: {account: 'hello@workflare.local', starred: true, thread: 't-99'},
    })
    expect(filteredMailLoc.pathname).toBe('/mail')
    expect(filteredMailLoc.search).toEqual({
      account: 'hello@workflare.local',
      starred: true,
      thread: 't-99',
    })

    const defaultContactsLoc = router.buildLocation({
      to: '/contacts',
      search: {account: 'all'},
    })
    expect(defaultContactsLoc.href).toBe('/contacts')
    expect(router.matchRoutes(defaultContactsLoc).map(m => m.routeId)).toEqual(['__root__', '/contacts'])

    const scopedCalendarLoc = router.buildLocation({
      to: '/calendar',
      search: {account: 'alice@workflare.local'},
    })
    expect(scopedCalendarLoc.href).toBe('/calendar?account=alice%40workflare.local')
    expect(router.matchRoutes(scopedCalendarLoc).map(m => m.routeId)).toEqual(['__root__', '/calendar'])
  })
})
