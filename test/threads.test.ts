import {describe, expect, it} from 'vitest'

import {bucketSmartInbox, groupMessagesIntoThreads, parseSearchOperators} from '@/client/lib/threads'
import type {MessageSummary} from '@/shared/types'

function makeMsg(overrides: Partial<MessageSummary> & {uid: number}): MessageSummary {
  return {
    accountEmail: 'hello@example.com',
    accountColor: '#3b82f6',
    accountName: 'Support',
    folder: 'INBOX',
    messageId: `<m${overrides.uid}@example.com>`,
    threadId: 'thread-1',
    subject: 'DNS setup question',
    from: {name: 'Bob', address: 'bob@example.net'},
    to: [{address: 'hello@example.com'}],
    cc: [],
    date: 1_700_000_000_000 + overrides.uid * 1000,
    snippet: 'Sample snippet',
    seen: false,
    flagged: false,
    answered: false,
    hasAttachments: false,
    size: 512,
    references: [],
    ...overrides,
  }
}

describe('Thread grouping, Smart Inbox buckets & search operators', () => {
  it('parses Gmail/Spark search operators cleanly', () => {
    const parsed = parseSearchOperators('is:unread is:pinned has:attachment from:bob invoice 2026')
    expect(parsed.unreadOnly).toBe(true)
    expect(parsed.starredOnly).toBe(true)
    expect(parsed.hasAttachment).toBe(true)
    expect(parsed.fromFilter).toBe('bob')
    expect(parsed.ftsQuery).toBe('invoice 2026')
  })

  it('collapses messages sharing a threadId and buckets into Smart Inbox sections', () => {
    const messages: MessageSummary[] = [
      makeMsg({uid: 1, threadId: 't-support', seen: true, from: {name: 'Bob', address: 'bob@example.net'}}),
      makeMsg({
        uid: 2,
        threadId: 't-support',
        seen: false,
        from: {name: 'Alice', address: 'alice@example.com'},
        sentByUser: 'alice@example.org',
      }),
      makeMsg({uid: 3, threadId: 't-pinned', seen: true, flagged: true, subject: 'Q4 Contract'}),
      makeMsg({uid: 4, threadId: 't-seen', seen: true, subject: 'Newsletter'}),
    ]

    const threads = groupMessagesIntoThreads(messages)
    expect(threads).toHaveLength(3)

    const support = threads.find(t => t.id.endsWith('t-support'))
    expect(support?.messages).toHaveLength(2)
    expect(support?.unreadCount).toBe(1)
    expect(support?.participants).toHaveLength(2)
    expect(support?.sentByUsers).toEqual(['alice@example.org'])

    const buckets = bucketSmartInbox(threads)
    expect(buckets.pinned).toHaveLength(1)
    expect(buckets.unread).toHaveLength(1)
    expect(buckets.seen).toHaveLength(1)
  })
})
