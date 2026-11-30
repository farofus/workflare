import {useCallback, useEffect, useMemo, useRef, useState} from 'react'

import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query'
import {getRouteApi} from '@tanstack/react-router'
import {toast} from 'sonner'

import {MessageListPane, type ReadingLayout} from '@/client/components/mail/MessageListPane'
import {MessageReaderPane} from '@/client/components/mail/MessageReaderPane'
import {useWorkspace} from '@/client/context/WorkspaceContext'
import {formatLocalizedFolderPath, formatMessageTimestamp, useI18n} from '@/client/i18n'
import {fetchMessages, mutateAccountMessages} from '@/client/lib/api'
import {resolveActiveAccount} from '@/client/lib/route-schemas'
import {groupMessagesIntoThreads, parseSearchOperators, type MailThread} from '@/client/lib/threads'
import type {MessageDetail, MessageSummary, MutateMessageInput} from '@/shared/types'

const mailRouteApi = getRouteApi('/mail')
const EMPTY_MESSAGES: MessageSummary[] = []

export function MailRouteView() {
  const queryClient = useQueryClient()
  const search = mailRouteApi.useSearch()
  const navigate = mailRouteApi.useNavigate()
  const {locale, t} = useI18n()

  const {accounts, writableAccounts, folders, theme, openNewCompose, openComposeWithDraft, sendMail, isSendingMail, syncMailboxes, isSyncingMailboxes} =
    useWorkspace()

  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())

  const selectedAccount = useMemo(() => resolveActiveAccount(accounts, search.account), [accounts, search.account])
  const parsedSearch = useMemo(() => parseSearchOperators(search.q), [search.q])

  const messagesQuery = useQuery({
    queryKey: ['messages', selectedAccount, search.folder, search.starred, search.unread, parsedSearch.ftsQuery],
    queryFn: () =>
      fetchMessages({
        account: selectedAccount,
        folder: search.starred ? 'ALL' : search.folder,
        ...(parsedSearch.ftsQuery ? {q: parsedSearch.ftsQuery} : {}),
        starredOnly: search.starred,
        unreadOnly: search.unread,
      }),
    enabled: accounts.length > 0,
  })

  const messages = messagesQuery.data?.messages ?? EMPTY_MESSAGES
  const threads = useMemo(() => groupMessagesIntoThreads(messages, parsedSearch), [messages, parsedSearch])
  const selectedThread = useMemo(() => (search.thread ? threads.find(th => th.id === search.thread) : undefined), [threads, search.thread])

  const setSelectedThreadId = useCallback(
    (threadId: string | undefined) => {
      void navigate({
        search: prev => ({...prev, thread: threadId}),
        replace: true,
      })
    },
    [navigate],
  )

  const mutateMail = useMutation({
    mutationFn: ({accountEmail, input}: {accountEmail: string; input: MutateMessageInput}) => mutateAccountMessages(accountEmail, input),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({queryKey: ['messages']})
      void queryClient.invalidateQueries({queryKey: ['folders', vars.accountEmail]})
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.actionFailed)
    },
  })

  const runThreadMutation = useCallback(
    async (thread: MailThread, action: MutateMessageInput['action']) => {
      await Promise.all(
        [...thread.allUidsByFolder.entries()].map(([folder, uids]) =>
          mutateMail.mutateAsync({
            accountEmail: thread.accountEmail,
            input: {action, folder, uids},
          }),
        ),
      )
    },
    [mutateMail],
  )

  const handleSelectThread = useCallback(
    (thread: MailThread) => {
      setSelectedThreadId(thread.id)
      const acc = accounts.find(a => a.email === thread.accountEmail)
      if (thread.unreadCount > 0 && (acc?.role === 'admin' || acc?.role === 'member')) {
        for (const [folder, uids] of thread.allUidsByFolder.entries()) {
          mutateMail.mutate({
            accountEmail: thread.accountEmail,
            input: {action: 'markRead', folder, uids},
          })
        }
      }
    },
    [accounts, mutateMail, setSelectedThreadId],
  )

  const handleArchiveThread = useCallback(
    (thread: MailThread) => {
      void runThreadMutation(thread, 'archive')
      if (search.thread === thread.id) setSelectedThreadId(undefined)
      toast.success(t.toasts.markedDone)
    },
    [runThreadMutation, search.thread, setSelectedThreadId, t.toasts.markedDone],
  )

  const handleTrashThread = useCallback(
    (thread: MailThread) => {
      void runThreadMutation(thread, 'trash')
      if (search.thread === thread.id) setSelectedThreadId(undefined)
      toast.success(t.toasts.movedToTrash)
    },
    [runThreadMutation, search.thread, setSelectedThreadId, t.toasts.movedToTrash],
  )

  const handleTogglePinThread = useCallback(
    (thread: MailThread) => {
      const latest = thread.latestMessage
      mutateMail.mutate({
        accountEmail: thread.accountEmail,
        input: {
          action: thread.isStarred ? 'unstar' : 'star',
          folder: latest.folder,
          uids: [latest.uid],
        },
      })
    },
    [mutateMail],
  )

  const handleToggleReadThread = useCallback(
    (thread: MailThread) => {
      const action = thread.unreadCount > 0 ? 'markRead' : 'markUnread'
      void runThreadMutation(thread, action)
    },
    [runThreadMutation],
  )

  const handleDeletePermanent = useCallback(
    (msg: MessageSummary) => {
      mutateMail.mutate({
        accountEmail: msg.accountEmail,
        input: {action: 'deletePermanent', folder: msg.folder, uids: [msg.uid]},
      })
      setSelectedThreadId(undefined)
      toast.success(t.toasts.deletedPermanently)
    },
    [mutateMail, setSelectedThreadId, t.toasts.deletedPermanently],
  )

  const handleBulkAction = useCallback(
    (action: 'archive' | 'trash' | 'markRead' | 'star') => {
      const targetThreads = threads.filter(th => selectedIds.has(th.id))
      if (targetThreads.length === 0) return

      const batches = new Map<string, {accountEmail: string; folder: string; uids: number[]}>()
      for (const thread of targetThreads) {
        const acc = accounts.find(a => a.email === thread.accountEmail)
        if (acc?.role !== 'admin' && acc?.role !== 'member') continue
        for (const [folder, uids] of thread.allUidsByFolder.entries()) {
          const bKey = `${thread.accountEmail}::${folder}`
          const existing = batches.get(bKey)
          if (existing) {
            existing.uids.push(...uids)
          } else {
            batches.set(bKey, {accountEmail: thread.accountEmail, folder, uids: [...uids]})
          }
        }
      }

      for (const batch of batches.values()) {
        mutateMail.mutate({
          accountEmail: batch.accountEmail,
          input: {action, folder: batch.folder, uids: batch.uids},
        })
      }

      setSelectedIds(new Set())
      if (action === 'archive' || action === 'trash') {
        setSelectedThreadId(undefined)
      }
      toast.success(t.toasts.bulkApplied(targetThreads.length))
    },
    [accounts, mutateMail, selectedIds, setSelectedThreadId, t.toasts, threads],
  )

  const handleOpenPopoutReply = useCallback(
    (detail: MessageDetail, replyAll: boolean, draftText?: string) => {
      const replyTo = detail.from.address
      const extraCc = replyAll
        ? [...detail.to, ...detail.cc]
            .map(a => a.address)
            .filter(addr => addr.toLowerCase() !== detail.accountEmail.toLowerCase() && addr.toLowerCase() !== replyTo.toLowerCase())
            .join(', ')
        : ''

      const subj = /^re:/i.test(detail.subject) ? detail.subject : `Re: ${detail.subject}`
      const quoted = (detail.textContent ?? detail.snippet)
        .split('\n')
        .map(line => `> ${line}`)
        .join('\n')

      const dateStr = formatMessageTimestamp(detail.date, locale, 'full')
      openComposeWithDraft({
        accountEmail: detail.accountEmail,
        to: replyTo,
        ...(extraCc ? {cc: extraCc} : {}),
        subject: subj,
        textBody: `${draftText ?? ''}\n\n${t.reader.quotedHeader(dateStr, detail.from.name || detail.from.address)}\n${quoted}`,
        inReplyTo: detail.messageId,
        references: [...detail.references, detail.messageId],
      })
    },
    [locale, openComposeWithDraft, t.reader],
  )

  const handleForward = useCallback(
    (detail: MessageDetail) => {
      const subj = /^fwd?:/i.test(detail.subject) ? detail.subject : `Fwd: ${detail.subject}`
      openComposeWithDraft({
        accountEmail: detail.accountEmail,
        subject: subj,
        textBody: `\n\n${t.reader.forwardedBanner}\n${t.reader.forwardedFrom}: ${detail.from.name || detail.from.address}\n${t.reader.forwardedSubject}: ${detail.subject}\n\n${detail.textContent ?? detail.snippet}`,
      })
    },
    [openComposeWithDraft, t.reader],
  )

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedIds.size > 0) {
          setSelectedIds(new Set())
          return
        }
        if (search.layout === 'list' && search.thread) {
          setSelectedThreadId(undefined)
          return
        }
      }

      const target = e.target as HTMLElement | null
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT' || target?.isContentEditable) {
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return

      if (e.key === '/') {
        e.preventDefault()
        searchInputRef.current?.focus()
        return
      }
      if (e.key === 'c' && writableAccounts.length > 0) {
        e.preventDefault()
        openNewCompose(selectedAccount)
        return
      }
      if ((e.key === 'j' || e.key === 'k') && threads.length > 0) {
        e.preventDefault()
        const idx = selectedThread ? threads.findIndex(th => th.id === selectedThread.id) : -1
        const nextIdx = e.key === 'j' ? Math.min(threads.length - 1, idx + 1) : Math.max(0, idx <= 0 ? 0 : idx - 1)
        const nextThread = threads[nextIdx]
        if (nextThread) handleSelectThread(nextThread)
        return
      }
      if (!selectedThread) return

      if (e.key === 'e') {
        e.preventDefault()
        handleArchiveThread(selectedThread)
      } else if (e.key === 's') {
        e.preventDefault()
        handleTogglePinThread(selectedThread)
      } else if (e.key === 'u') {
        e.preventDefault()
        handleToggleReadThread(selectedThread)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    handleArchiveThread,
    handleSelectThread,
    handleTogglePinThread,
    handleToggleReadThread,
    openNewCompose,
    search.layout,
    search.thread,
    selectedAccount,
    selectedIds.size,
    selectedThread,
    setSelectedThreadId,
    threads,
    writableAccounts.length,
  ])

  const selectedAccountSummary = selectedThread ? accounts.find(a => a.email === selectedThread.accountEmail) : undefined
  const listTitle = search.starred
    ? t.folders.pinned
    : search.unread
      ? t.folders.unread
      : selectedAccount === 'all'
        ? t.nav.unifiedInbox
        : formatLocalizedFolderPath(search.folder, folders, t)
  const isInboxView = search.folder.toUpperCase() === 'INBOX' && !search.starred && !search.unread
  const showListPane = search.layout === 'split' || !selectedThread
  const showReaderPane = search.layout === 'split' || Boolean(selectedThread)

  return (
    <>
      {showListPane && (
        <MessageListPane
          title={listTitle}
          threads={threads}
          inboxMode={search.mode}
          isInboxView={isInboxView}
          readingLayout={search.layout}
          onChangeReadingLayout={(layout: ReadingLayout) => {
            void navigate({search: prev => ({...prev, layout}), replace: true})
          }}
          isLoading={messagesQuery.isLoading}
          isSyncing={isSyncingMailboxes || messagesQuery.isFetching}
          selectedThreadId={selectedThread?.id}
          selectedIds={selectedIds}
          onToggleSelectId={id => {
            setSelectedIds(prev => {
              const next = new Set(prev)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              return next
            })
          }}
          onClearSelection={() => setSelectedIds(new Set())}
          showAccountBadge={selectedAccount === 'all'}
          searchQuery={search.q}
          onSearchChange={q => {
            void navigate({search: prev => ({...prev, q}), replace: true})
          }}
          onSelectThread={handleSelectThread}
          onArchiveThread={handleArchiveThread}
          onTrashThread={handleTrashThread}
          onTogglePinThread={handleTogglePinThread}
          onToggleReadThread={handleToggleReadThread}
          onBulkAction={handleBulkAction}
          onSync={() => syncMailboxes(selectedAccount, search.folder)}
          searchInputRef={searchInputRef}
        />
      )}

      {showReaderPane && (
        <MessageReaderPane
          thread={selectedThread}
          accountRole={selectedAccountSummary?.role}
          accountSummary={selectedAccountSummary}
          showBackButton={search.layout === 'list'}
          onBack={() => setSelectedThreadId(undefined)}
          theme={theme}
          isSendingInline={isSendingMail}
          onArchiveThread={handleArchiveThread}
          onTrashThread={handleTrashThread}
          onDeletePermanent={handleDeletePermanent}
          onToggleReadThread={handleToggleReadThread}
          onTogglePinThread={handleTogglePinThread}
          onOpenPopoutReply={handleOpenPopoutReply}
          onForward={handleForward}
          onSendInlineReply={sendMail}
        />
      )}
    </>
  )
}
