import {useCallback, useEffect, useMemo, useState} from 'react'

import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query'
import {Outlet, useNavigate, useRouterState} from '@tanstack/react-router'
import {toast} from 'sonner'

import {AccountSidebar, type ActiveModule, type InboxMode} from '@/client/components/mail/AccountSidebar'
import {CommandPalette} from '@/client/components/mail/CommandPalette'
import {ComposeDialog, type ComposeDraftInit} from '@/client/components/mail/ComposeDialog'
import {WorkspaceContext, type WorkspaceContextValue} from '@/client/context/WorkspaceContext'
import {useRealtimeMailboxes} from '@/client/hooks/useRealtimeMailboxes'
import {useI18n} from '@/client/i18n'
import {fetchAccountFolders, fetchSession, sendOutboundMail, setDevUserOverride, triggerAccountSync} from '@/client/lib/api'
import {parseMailSearch, parseModuleSearch, resolveActiveAccount} from '@/client/lib/route-schemas'
import type {AccessibleAccountSummary} from '@/shared/config'
import type {FolderSummary, SendMailInput} from '@/shared/types'

const EMPTY_ACCOUNTS: AccessibleAccountSummary[] = []
const EMPTY_FOLDERS: FolderSummary[] = []

function resolveActiveModule(pathname: string): ActiveModule {
  if (pathname.startsWith('/contacts')) return 'contacts'
  if (pathname.startsWith('/calendar')) return 'calendar'
  return 'mail'
}

export function WorkspaceShell() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useRouterState({select: state => state.location})
  const {locale, setLocale, applyServerDefaultLocale, t} = useI18n()

  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false)
  const [composeOpen, setComposeOpen] = useState<boolean>(false)
  const [composeInit, setComposeInit] = useState<ComposeDraftInit | undefined>(undefined)
  const [commandOpen, setCommandOpen] = useState<boolean>(false)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandOpen(prev => !prev)
      }
    }
    window.addEventListener('keydown', onGlobalKeyDown)
    return () => window.removeEventListener('keydown', onGlobalKeyDown)
  }, [])

  const sessionQuery = useQuery({
    queryKey: ['session'],
    queryFn: fetchSession,
  })

  const session = sessionQuery.data

  useEffect(() => {
    applyServerDefaultLocale(session?.defaultLocale)
  }, [applyServerDefaultLocale, session?.defaultLocale])

  const accounts = session?.accounts ?? EMPTY_ACCOUNTS
  const writableAccounts = useMemo(() => accounts.filter(a => a.role === 'admin' || a.role === 'member'), [accounts])

  const activeModule = resolveActiveModule(location.pathname)
  const mailSearch = useMemo(() => parseMailSearch((location.search ?? {}) as Record<string, unknown>), [location.search])
  const moduleSearch = useMemo(() => parseModuleSearch((location.search ?? {}) as Record<string, unknown>), [location.search])

  const requestedAccount = activeModule === 'mail' ? mailSearch.account : moduleSearch.account
  const selectedAccount = useMemo(() => resolveActiveAccount(accounts, requestedAccount), [accounts, requestedAccount])

  const {connectedCount} = useRealtimeMailboxes(accounts, session?.userEmail)

  const foldersQuery = useQuery({
    queryKey: ['folders', selectedAccount],
    queryFn: () => fetchAccountFolders(selectedAccount),
    enabled: Boolean(session && selectedAccount !== 'all'),
  })
  const folders = foldersQuery.data?.folders ?? EMPTY_FOLDERS

  const syncMutation = useMutation({
    mutationFn: async ({account, folder}: {account: string; folder: string}) => {
      if (account === 'all') {
        await Promise.all(accounts.map(acc => triggerAccountSync(acc.email, 'INBOX')))
      } else {
        await triggerAccountSync(account, folder)
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({queryKey: ['messages']})
      void queryClient.invalidateQueries({queryKey: ['folders']})
      toast.success(t.toasts.mailboxesSynced)
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.syncFailed)
    },
  })

  const sendMutation = useMutation({
    mutationFn: (input: SendMailInput) => sendOutboundMail(input),
    onSuccess: (_res, vars) => {
      setComposeOpen(false)
      toast.success(t.toasts.messageSent)
      void queryClient.invalidateQueries({queryKey: ['messages']})
      void queryClient.invalidateQueries({queryKey: ['folders', vars.accountEmail]})
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.sendFailed)
    },
  })

  const openNewCompose = useCallback(
    (preferredAccountArg?: string) => {
      const candidate = preferredAccountArg ?? selectedAccount
      const preferredAccount = candidate !== 'all' && writableAccounts.some(a => a.email === candidate) ? candidate : writableAccounts[0]?.email
      if (!preferredAccount) return
      setComposeInit({accountEmail: preferredAccount})
      setComposeOpen(true)
    },
    [selectedAccount, writableAccounts],
  )

  const openComposeWithDraft = useCallback((draft: ComposeDraftInit) => {
    setComposeInit(draft)
    setComposeOpen(true)
  }, [])

  const toggleTheme = useCallback(() => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => !prev)
  }, [])

  const syncMailboxes = useCallback(
    (account: string, folder: string) => {
      syncMutation.mutate({account, folder})
    },
    [syncMutation],
  )

  const sendMail = useCallback(
    async (input: SendMailInput) => {
      await sendMutation.mutateAsync(input)
    },
    [sendMutation],
  )

  const handleSelectModule = useCallback(
    (mod: ActiveModule) => {
      if (mod === 'mail') {
        void navigate({
          to: '/mail',
          search: prev => ({...parseMailSearch((prev ?? {}) as Record<string, unknown>), account: selectedAccount}),
        })
      } else if (mod === 'contacts') {
        void navigate({to: '/contacts', search: {account: selectedAccount}})
      } else {
        void navigate({to: '/calendar', search: {account: selectedAccount}})
      }
    },
    [navigate, selectedAccount],
  )

  const handleSelectAccount = useCallback(
    (acc: string) => {
      if (activeModule === 'contacts') {
        void navigate({to: '/contacts', search: {account: acc}})
        return
      }
      if (activeModule === 'calendar') {
        void navigate({to: '/calendar', search: {account: acc}})
        return
      }
      void navigate({
        to: '/mail',
        search: prev => ({
          ...parseMailSearch((prev ?? {}) as Record<string, unknown>),
          account: acc,
          folder: 'INBOX',
          starred: false,
          unread: false,
          thread: undefined,
        }),
      })
    },
    [activeModule, navigate],
  )

  const handleChangeInboxMode = useCallback(
    (mode: InboxMode) => {
      void navigate({
        to: '/mail',
        search: prev => ({...parseMailSearch((prev ?? {}) as Record<string, unknown>), mode}),
      })
    },
    [navigate],
  )

  const handleSwitchDevUser = useCallback(
    (email: string) => {
      setDevUserOverride(email)
      void navigate({to: '/mail', search: parseMailSearch({})})
      void queryClient.invalidateQueries()
    },
    [navigate, queryClient],
  )

  const contextValue = useMemo<WorkspaceContextValue | undefined>(() => {
    if (!session) return undefined
    return {
      session,
      accounts,
      writableAccounts,
      folders,
      theme,
      toggleTheme,
      sidebarCollapsed,
      toggleSidebar,
      openNewCompose,
      openComposeWithDraft,
      openCommandPalette: () => setCommandOpen(true),
      sendMail,
      isSendingMail: sendMutation.isPending,
      syncMailboxes,
      isSyncingMailboxes: syncMutation.isPending,
    }
  }, [
    accounts,
    folders,
    openComposeWithDraft,
    openNewCompose,
    sendMail,
    sendMutation.isPending,
    session,
    sidebarCollapsed,
    syncMailboxes,
    syncMutation.isPending,
    theme,
    toggleSidebar,
    toggleTheme,
    writableAccounts,
  ])

  if (sessionQuery.isLoading) {
    return <div className="bg-background text-muted-foreground flex h-screen items-center justify-center text-sm">{t.auth.authenticating}</div>
  }

  if (sessionQuery.isError || !session || !contextValue) {
    return (
      <div className="bg-background flex h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="border-destructive/40 bg-card max-w-md space-y-2 rounded-2xl border p-6">
          <h1 className="text-destructive text-base font-semibold">{t.auth.accessDenied}</h1>
          <p className="text-muted-foreground text-xs">{sessionQuery.error instanceof Error ? sessionQuery.error.message : t.auth.verifyFailed}</p>
        </div>
      </div>
    )
  }

  return (
    <WorkspaceContext.Provider value={contextValue}>
      <div className="bg-background text-foreground flex h-screen w-screen overflow-hidden">
        <AccountSidebar
          session={session}
          activeModule={activeModule}
          onSelectModule={handleSelectModule}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={toggleSidebar}
          inboxMode={mailSearch.mode}
          onChangeInboxMode={handleChangeInboxMode}
          selectedAccount={selectedAccount}
          onSelectAccount={handleSelectAccount}
          selectedFolder={mailSearch.folder}
          starredOnly={mailSearch.starred}
          unreadOnly={mailSearch.unread}
          onSelectView={opts => {
            void navigate({
              to: '/mail',
              search: prev => ({
                ...parseMailSearch((prev ?? {}) as Record<string, unknown>),
                account: selectedAccount,
                folder: opts.folder,
                starred: Boolean(opts.starredOnly),
                unread: Boolean(opts.unreadOnly),
                thread: undefined,
              }),
            })
          }}
          folders={folders}
          canComposeAny={writableAccounts.length > 0}
          onOpenCompose={() => openNewCompose(selectedAccount)}
          onOpenCommandPalette={() => setCommandOpen(true)}
          wsConnectedCount={connectedCount}
          theme={theme}
          onToggleTheme={toggleTheme}
          locale={locale}
          onChangeLocale={setLocale}
          onSwitchDevUser={handleSwitchDevUser}
        />

        <Outlet />

        <ComposeDialog
          open={composeOpen}
          onOpenChange={setComposeOpen}
          writableAccounts={writableAccounts}
          initialDraft={composeInit}
          isSending={sendMutation.isPending}
          onSend={sendMail}
        />

        <CommandPalette
          open={commandOpen}
          onOpenChange={setCommandOpen}
          accounts={accounts}
          canCompose={writableAccounts.length > 0}
          theme={theme}
          locale={locale}
          onChangeLocale={setLocale}
          onCompose={() => openNewCompose(selectedAccount)}
          onSync={() => syncMailboxes(selectedAccount, mailSearch.folder)}
          onToggleInboxMode={() => handleChangeInboxMode(mailSearch.mode === 'smart' ? 'classic' : 'smart')}
          onToggleLayout={() => {
            void navigate({
              to: '/mail',
              search: prev => {
                const cur = parseMailSearch((prev ?? {}) as Record<string, unknown>)
                return {...cur, layout: cur.layout === 'split' ? 'list' : 'split'}
              },
            })
          }}
          onToggleTheme={toggleTheme}
          onNavigateView={opts => {
            void navigate({
              to: '/mail',
              search: prev => {
                const cur = parseMailSearch((prev ?? {}) as Record<string, unknown>)
                return {
                  ...cur,
                  ...(opts.account !== undefined ? {account: opts.account} : {}),
                  ...(opts.folder !== undefined ? {folder: opts.folder} : {}),
                  ...(opts.starredOnly !== undefined ? {starred: opts.starredOnly} : {}),
                  ...(opts.unreadOnly !== undefined ? {unread: opts.unreadOnly} : {}),
                  thread: undefined,
                }
              },
            })
          }}
          onSelectModule={handleSelectModule}
        />
      </div>
    </WorkspaceContext.Provider>
  )
}
