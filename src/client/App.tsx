import {useCallback, useEffect, useMemo, useRef, useState} from 'react'

import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query'
import {toast} from 'sonner'

import {AccountSidebar, type ActiveModule, type InboxMode} from '@/client/components/mail/AccountSidebar'
import {CommandPalette} from '@/client/components/mail/CommandPalette'
import {ComposeDialog, type ComposeDraftInit} from '@/client/components/mail/ComposeDialog'
import {MessageListPane, type ReadingLayout} from '@/client/components/mail/MessageListPane'
import {MessageReaderPane} from '@/client/components/mail/MessageReaderPane'
import {UpcomingModuleView} from '@/client/components/mail/UpcomingModuleView'
import {useRealtimeMailboxes} from '@/client/hooks/useRealtimeMailboxes'
import {
  fetchAccountFolders,
  fetchMessages,
  fetchSession,
  mutateAccountMessages,
  sendOutboundMail,
  setDevUserOverride,
  triggerAccountSync,
} from '@/client/lib/api'
import {groupMessagesIntoThreads, parseSearchOperators, type MailThread} from '@/client/lib/threads'
import type {AccessibleAccountSummary} from '@/shared/config'
import type {MessageDetail, MessageSummary, MutateMessageInput, SendMailInput} from '@/shared/types'

const EMPTY_ACCOUNTS: AccessibleAccountSummary[] = []
const EMPTY_MESSAGES: MessageSummary[] = []

export function App() {
  const queryClient = useQueryClient()
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [activeModule, setActiveModule] = useState<ActiveModule>('mail')
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false)
  const [inboxMode, setInboxMode] = useState<InboxMode>('smart')
  const [readingLayout, setReadingLayout] = useState<ReadingLayout>('split')

  const [selectedAccountRaw, setSelectedAccount] = useState<string>('all')
  const [selectedFolder, setSelectedFolder] = useState<string>('INBOX')
  const [starredOnly, setStarredOnly] = useState<boolean>(false)
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false)
  const [searchQuery, setSearchQuery] = useState<string>('')

  const [selectedThreadId, setSelectedThreadId] = useState<string | undefined>(undefined)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [composeOpen, setComposeOpen] = useState<boolean>(false)
  const [composeInit, setComposeInit] = useState<ComposeDraftInit | undefined>(undefined)
  const [commandOpen, setCommandOpen] = useState<boolean>(false)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  const sessionQuery = useQuery({
    queryKey: ['session'],
    queryFn: fetchSession,
  })

  const session = sessionQuery.data
  const accounts = session?.accounts ?? EMPTY_ACCOUNTS

  const selectedAccount = useMemo(() => {
    if (accounts.length === 0) return 'all'
    if (accounts.length === 1 && selectedAccountRaw === 'all' && accounts[0]) {
      return accounts[0].email
    }
    if (selectedAccountRaw !== 'all' && !accounts.some(a => a.email === selectedAccountRaw)) {
      return accounts.length > 1 ? 'all' : (accounts[0]?.email ?? 'all')
    }
    return selectedAccountRaw
  }, [accounts, selectedAccountRaw])

  const {connectedCount} = useRealtimeMailboxes(accounts, session?.userEmail)

  const parsedSearch = useMemo(() => parseSearchOperators(searchQuery), [searchQuery])

  const foldersQuery = useQuery({
    queryKey: ['folders', selectedAccount],
    queryFn: () => fetchAccountFolders(selectedAccount),
    enabled: Boolean(session && selectedAccount !== 'all'),
  })

  const messagesQuery = useQuery({
    queryKey: ['messages', selectedAccount, selectedFolder, starredOnly, unreadOnly, parsedSearch.ftsQuery],
    queryFn: () =>
      fetchMessages({
        account: selectedAccount,
        folder: starredOnly ? 'ALL' : selectedFolder,
        ...(parsedSearch.ftsQuery ? {q: parsedSearch.ftsQuery} : {}),
        starredOnly,
        unreadOnly,
      }),
    enabled: Boolean(session && accounts.length > 0 && activeModule === 'mail'),
  })

  const messages = messagesQuery.data?.messages ?? EMPTY_MESSAGES
  const threads = useMemo(() => groupMessagesIntoThreads(messages, parsedSearch), [messages, parsedSearch])

  const selectedThread = useMemo(() => (selectedThreadId ? threads.find(t => t.id === selectedThreadId) : undefined), [threads, selectedThreadId])

  const mutateMail = useMutation({
    mutationFn: ({accountEmail, input}: {accountEmail: string; input: MutateMessageInput}) => mutateAccountMessages(accountEmail, input),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({queryKey: ['messages']})
      void queryClient.invalidateQueries({queryKey: ['folders', vars.accountEmail]})
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : 'Action failed')
    },
  })

  const syncMutation = useMutation({
    mutationFn: async () => {
      if (selectedAccount === 'all') {
        await Promise.all(accounts.map(acc => triggerAccountSync(acc.email, 'INBOX')))
      } else {
        await triggerAccountSync(selectedAccount, selectedFolder)
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey: ['messages']})
      void queryClient.invalidateQueries({queryKey: ['folders']})
      toast.success('Mailboxes synchronized')
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : 'Sync failed')
    },
  })

  const sendMutation = useMutation({
    mutationFn: (input: SendMailInput) => sendOutboundMail(input),
    onSuccess: (_res, vars) => {
      setComposeOpen(false)
      toast.success('Message sent')
      void queryClient.invalidateQueries({queryKey: ['messages']})
      void queryClient.invalidateQueries({queryKey: ['folders', vars.accountEmail]})
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : 'Failed to send message')
    },
  })

  const writableAccounts = useMemo(() => accounts.filter(a => a.role === 'admin' || a.role === 'member'), [accounts])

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
    [accounts, mutateMail],
  )

  const handleArchiveThread = useCallback(
    (thread: MailThread) => {
      void runThreadMutation(thread, 'archive')
      if (selectedThreadId === thread.id) setSelectedThreadId(undefined)
      toast.success('Marked Done')
    },
    [runThreadMutation, selectedThreadId],
  )

  const handleTrashThread = useCallback(
    (thread: MailThread) => {
      void runThreadMutation(thread, 'trash')
      if (selectedThreadId === thread.id) setSelectedThreadId(undefined)
      toast.success('Moved to Trash')
    },
    [runThreadMutation, selectedThreadId],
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
      toast.success('Deleted permanently')
    },
    [mutateMail],
  )

  const handleBulkAction = useCallback(
    (action: 'archive' | 'trash' | 'markRead' | 'star') => {
      const targetThreads = threads.filter(t => selectedIds.has(t.id))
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
      toast.success(`Applied to ${targetThreads.length} conversation${targetThreads.length > 1 ? 's' : ''}`)
    },
    [accounts, mutateMail, selectedIds, threads],
  )

  const openNewCompose = useCallback(() => {
    const preferredAccount = selectedAccount !== 'all' && writableAccounts.some(a => a.email === selectedAccount) ? selectedAccount : writableAccounts[0]?.email
    if (!preferredAccount) return
    setComposeInit({accountEmail: preferredAccount})
    setComposeOpen(true)
  }, [selectedAccount, writableAccounts])

  const handleOpenPopoutReply = useCallback((detail: MessageDetail, replyAll: boolean, draftText?: string) => {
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

    setComposeInit({
      accountEmail: detail.accountEmail,
      to: replyTo,
      ...(extraCc ? {cc: extraCc} : {}),
      subject: subj,
      textBody: `${draftText ?? ''}\n\nOn ${new Date(detail.date).toLocaleString()}, ${detail.from.name || detail.from.address} wrote:\n${quoted}`,
      inReplyTo: detail.messageId,
      references: [...detail.references, detail.messageId],
    })
    setComposeOpen(true)
  }, [])

  const handleForward = useCallback((detail: MessageDetail) => {
    const subj = /^fwd?:/i.test(detail.subject) ? detail.subject : `Fwd: ${detail.subject}`
    setComposeInit({
      accountEmail: detail.accountEmail,
      subject: subj,
      textBody: `\n\n---------- Forwarded message ----------\nFrom: ${detail.from.name || detail.from.address}\nSubject: ${detail.subject}\n\n${detail.textContent ?? detail.snippet}`,
    })
    setComposeOpen(true)
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandOpen(prev => !prev)
        return
      }

      if (e.key === 'Escape') {
        if (selectedIds.size > 0) {
          setSelectedIds(new Set())
          return
        }
        if (readingLayout === 'list' && selectedThreadId) {
          setSelectedThreadId(undefined)
          return
        }
      }

      const target = e.target as HTMLElement | null
      if (commandOpen || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT' || target?.isContentEditable) {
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
        openNewCompose()
        return
      }
      if ((e.key === 'j' || e.key === 'k') && threads.length > 0) {
        e.preventDefault()
        const idx = selectedThread ? threads.findIndex(t => t.id === selectedThread.id) : -1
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
    commandOpen,
    handleArchiveThread,
    handleSelectThread,
    handleTogglePinThread,
    handleToggleReadThread,
    openNewCompose,
    readingLayout,
    selectedIds.size,
    selectedThread,
    selectedThreadId,
    threads,
    writableAccounts.length,
  ])

  const handleSwitchDevUser = (email: string) => {
    setDevUserOverride(email)
    setSelectedThreadId(undefined)
    setSelectedIds(new Set())
    setSelectedAccount('all')
    void queryClient.invalidateQueries()
  }

  if (sessionQuery.isLoading) {
    return (
      <div className="bg-background text-muted-foreground flex h-screen items-center justify-center text-sm">Authenticating via Cloudflare Zero Trust…</div>
    )
  }

  if (sessionQuery.isError || !session) {
    return (
      <div className="bg-background flex h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="border-destructive/40 bg-card max-w-md space-y-2 rounded-2xl border p-6">
          <h1 className="text-destructive text-base font-semibold">Access Denied</h1>
          <p className="text-muted-foreground text-xs">
            {sessionQuery.error instanceof Error ? sessionQuery.error.message : 'Unable to verify Cloudflare Access session.'}
          </p>
        </div>
      </div>
    )
  }

  const selectedAccountSummary = selectedThread ? accounts.find(a => a.email === selectedThread.accountEmail) : undefined

  const listTitle = starredOnly ? 'Pinned' : unreadOnly ? 'Unread' : selectedAccount === 'all' ? 'Unified Inbox' : selectedFolder

  const isInboxView = selectedFolder.toUpperCase() === 'INBOX' && !starredOnly && !unreadOnly
  const showListPane = readingLayout === 'split' || !selectedThread
  const showReaderPane = readingLayout === 'split' || Boolean(selectedThread)

  return (
    <div className="bg-background text-foreground flex h-screen w-screen overflow-hidden">
      <AccountSidebar
        session={session}
        activeModule={activeModule}
        onSelectModule={setActiveModule}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed(prev => !prev)}
        inboxMode={inboxMode}
        onChangeInboxMode={setInboxMode}
        selectedAccount={selectedAccount}
        onSelectAccount={acc => {
          setSelectedAccount(acc)
          setSelectedFolder('INBOX')
          setStarredOnly(false)
          setUnreadOnly(false)
          setSelectedThreadId(undefined)
          setSelectedIds(new Set())
        }}
        selectedFolder={selectedFolder}
        starredOnly={starredOnly}
        unreadOnly={unreadOnly}
        onSelectView={opts => {
          setSelectedFolder(opts.folder)
          setStarredOnly(Boolean(opts.starredOnly))
          setUnreadOnly(Boolean(opts.unreadOnly))
          setSelectedThreadId(undefined)
          setSelectedIds(new Set())
        }}
        folders={foldersQuery.data?.folders ?? []}
        canComposeAny={writableAccounts.length > 0}
        onOpenCompose={openNewCompose}
        onOpenCommandPalette={() => setCommandOpen(true)}
        wsConnectedCount={connectedCount}
        theme={theme}
        onToggleTheme={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
        onSwitchDevUser={handleSwitchDevUser}
      />

      {activeModule === 'mail' ? (
        <>
          {showListPane && (
            <MessageListPane
              title={listTitle}
              threads={threads}
              inboxMode={inboxMode}
              isInboxView={isInboxView}
              readingLayout={readingLayout}
              onChangeReadingLayout={setReadingLayout}
              isLoading={messagesQuery.isLoading}
              isSyncing={syncMutation.isPending || messagesQuery.isFetching}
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
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onSelectThread={handleSelectThread}
              onArchiveThread={handleArchiveThread}
              onTrashThread={handleTrashThread}
              onTogglePinThread={handleTogglePinThread}
              onToggleReadThread={handleToggleReadThread}
              onBulkAction={handleBulkAction}
              onSync={() => syncMutation.mutate()}
              searchInputRef={searchInputRef}
            />
          )}

          {showReaderPane && (
            <MessageReaderPane
              thread={selectedThread}
              accountRole={selectedAccountSummary?.role}
              accountSummary={selectedAccountSummary}
              showBackButton={readingLayout === 'list'}
              onBack={() => setSelectedThreadId(undefined)}
              theme={theme}
              isSendingInline={sendMutation.isPending}
              onArchiveThread={handleArchiveThread}
              onTrashThread={handleTrashThread}
              onDeletePermanent={handleDeletePermanent}
              onToggleReadThread={handleToggleReadThread}
              onTogglePinThread={handleTogglePinThread}
              onOpenPopoutReply={handleOpenPopoutReply}
              onForward={handleForward}
              onSendInlineReply={async input => {
                await sendMutation.mutateAsync(input)
              }}
            />
          )}
        </>
      ) : (
        <UpcomingModuleView module={activeModule} accounts={accounts} />
      )}

      <ComposeDialog
        open={composeOpen}
        onOpenChange={setComposeOpen}
        writableAccounts={writableAccounts}
        initialDraft={composeInit}
        isSending={sendMutation.isPending}
        onSend={async input => {
          await sendMutation.mutateAsync(input)
        }}
      />

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        accounts={accounts}
        canCompose={writableAccounts.length > 0}
        theme={theme}
        onCompose={openNewCompose}
        onSync={() => syncMutation.mutate()}
        onToggleInboxMode={() => setInboxMode(prev => (prev === 'smart' ? 'classic' : 'smart'))}
        onToggleLayout={() => setReadingLayout(prev => (prev === 'split' ? 'list' : 'split'))}
        onToggleTheme={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
        onNavigateView={opts => {
          setActiveModule('mail')
          if (opts.account !== undefined) setSelectedAccount(opts.account)
          if (opts.folder !== undefined) setSelectedFolder(opts.folder)
          if (opts.starredOnly !== undefined) setStarredOnly(opts.starredOnly)
          if (opts.unreadOnly !== undefined) setUnreadOnly(opts.unreadOnly)
          setSelectedThreadId(undefined)
        }}
        onSelectModule={setActiveModule}
      />
    </div>
  )
}
