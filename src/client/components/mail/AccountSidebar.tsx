import {
  Archive,
  Calendar,
  Command,
  FileText,
  Flame,
  Globe,
  Inbox,
  Layers,
  Mail,
  MailCheck,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PenSquare,
  Pin,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Users,
} from 'lucide-react'

import {Badge} from '@/client/components/ui/Badge'
import {Button} from '@/client/components/ui/Button'
import {Popover, PopoverContent, PopoverTrigger} from '@/client/components/ui/Popover'
import {formatLocalizedFolderName, LOCALE_OPTIONS, useI18n} from '@/client/i18n'
import {cn} from '@/client/lib/cn'
import {initialsForAddress} from '@/client/lib/threads'
import type {SupportedLocale} from '@/shared/config'
import type {FolderSummary, SessionInfo} from '@/shared/types'

export type ActiveModule = 'mail' | 'contacts' | 'calendar'
export type InboxMode = 'smart' | 'classic'

interface AccountSidebarProps {
  session: SessionInfo
  activeModule: ActiveModule
  onSelectModule: (mod: ActiveModule) => void
  sidebarCollapsed: boolean
  onToggleSidebar: () => void
  inboxMode: InboxMode
  onChangeInboxMode: (mode: InboxMode) => void
  selectedAccount: string
  onSelectAccount: (account: string) => void
  selectedFolder: string
  starredOnly: boolean
  unreadOnly: boolean
  onSelectView: (opts: {folder: string; starredOnly?: boolean; unreadOnly?: boolean}) => void
  folders: FolderSummary[]
  canComposeAny: boolean
  onOpenCompose: () => void
  onOpenCommandPalette: () => void
  wsConnectedCount: number
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  locale: SupportedLocale
  onChangeLocale: (locale: SupportedLocale) => void
  onSwitchDevUser: (email: string) => void
}

function iconForFolder(folder: FolderSummary) {
  switch (folder.specialUse) {
    case 'inbox':
      return Inbox
    case 'sent':
      return Send
    case 'drafts':
      return FileText
    case 'archive':
      return MailCheck
    case 'trash':
      return Trash2
    default:
      return Archive
  }
}

export function AccountSidebar({
  session,
  activeModule,
  onSelectModule,
  sidebarCollapsed,
  onToggleSidebar,
  inboxMode,
  onChangeInboxMode,
  selectedAccount,
  onSelectAccount,
  selectedFolder,
  starredOnly,
  unreadOnly,
  onSelectView,
  folders,
  canComposeAny,
  onOpenCompose,
  onOpenCommandPalette,
  wsConnectedCount,
  theme,
  onToggleTheme,
  locale,
  onChangeLocale,
  onSwitchDevUser,
}: AccountSidebarProps) {
  const {t} = useI18n()
  const sharedAccounts = session.accounts.filter(a => a.isShared)
  const userInitials = initialsForAddress({address: session.userEmail})

  return (
    <div className="flex h-full shrink-0 select-none">
      {/* Far-left Spark Icon & Account Rail */}
      <nav aria-label={t.nav.workspaceNavAria} className="border-sidebar-border bg-rail flex h-full w-14 flex-col items-center justify-between border-r py-3">
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={onToggleSidebar}
            title={sidebarCollapsed ? t.nav.expandSidebar : t.nav.collapseSidebar}
            className="bg-primary text-primary-foreground focus-visible:ring-ring flex size-9 cursor-pointer items-center justify-center rounded-xl shadow-sm transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:outline-none">
            <Flame className="size-4" />
          </button>

          <div className="bg-border my-0.5 h-px w-6" />

          {/* Module Rail */}
          <div className="flex flex-col items-center gap-1">
            {(
              [
                {id: 'mail', label: t.nav.mail, Icon: Mail},
                {id: 'contacts', label: t.nav.contacts, Icon: Users},
                {id: 'calendar', label: t.nav.calendar, Icon: Calendar},
              ] as const
            ).map(({id, label, Icon}) => {
              const active = activeModule === id
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={label}
                  onClick={() => onSelectModule(id)}
                  className={cn(
                    'relative flex size-9 cursor-pointer items-center justify-center rounded-xl transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    active ? 'bg-card text-primary shadow-xs' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}>
                  {active && <span className="bg-primary absolute top-2 bottom-2 left-0 w-0.5 rounded-r" />}
                  <Icon className="size-4" />
                </button>
              )
            })}
          </div>

          <div className="bg-border my-0.5 h-px w-6" />

          {/* Spark Account Switcher Avatars */}
          <div className="flex flex-col items-center gap-1.5">
            {session.accounts.length > 1 && (
              <button
                type="button"
                title={t.nav.unifiedInboxTitle}
                aria-label={t.nav.unifiedInbox}
                onClick={() => onSelectAccount('all')}
                className={cn(
                  'flex size-8 cursor-pointer items-center justify-center rounded-full border text-xs font-semibold transition-all focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  selectedAccount === 'all'
                    ? 'border-primary bg-primary/15 text-primary ring-2 ring-primary/25'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}>
                <Layers className="size-3.5" />
              </button>
            )}

            {session.accounts.map(acc => {
              const isSelected = selectedAccount === acc.email
              const initials = initialsForAddress({name: acc.displayName, address: acc.email})
              return (
                <button
                  key={acc.email}
                  type="button"
                  title={`${acc.displayName} (${acc.email}) · ${acc.role}`}
                  aria-label={acc.email}
                  onClick={() => onSelectAccount(acc.email)}
                  style={{
                    backgroundColor: isSelected ? acc.color : undefined,
                    borderColor: acc.color,
                  }}
                  className={cn(
                    'relative flex size-8 cursor-pointer items-center justify-center rounded-full border-2 text-[11px] font-semibold transition-all focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    isSelected ? 'text-white shadow-sm scale-105' : 'bg-card text-foreground hover:scale-105',
                  )}>
                  {initials}
                  {acc.isShared && (
                    <span title={t.nav.sharedMailbox} className="border-rail absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border bg-sky-500" />
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* Bottom Utility Rail */}
        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            title={t.nav.commandCenterShortcut}
            aria-label={t.nav.openCommandCenter}
            onClick={onOpenCommandPalette}
            className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-8 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none">
            <Command className="size-4" />
          </button>

          <Popover>
            <PopoverTrigger
              title={`${t.auth.language}: ${locale.toUpperCase()}`}
              aria-label={t.auth.language}
              className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-8 cursor-pointer items-center justify-center rounded-lg font-mono text-[10px] font-semibold uppercase transition-colors focus-visible:ring-2 focus-visible:outline-none">
              {locale}
            </PopoverTrigger>
            <PopoverContent sideOffset={10} className="w-40 p-1.5">
              <div className="space-y-0.5">
                {LOCALE_OPTIONS.map(opt => (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => onChangeLocale(opt.code)}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors hover:bg-accent',
                      locale === opt.code && 'bg-primary/10 font-semibold text-primary',
                    )}>
                    <span>{opt.label}</span>
                    <span className="font-mono text-[10px] uppercase opacity-75">{opt.short}</span>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          <button
            type="button"
            title={theme === 'dark' ? t.nav.switchToLight : t.nav.switchToDark}
            aria-label={t.nav.toggleThemeAria}
            onClick={onToggleTheme}
            className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex size-8 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:outline-none">
            {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>

          <Popover>
            <PopoverTrigger
              title={`${session.userEmail} (${t.auth.liveCount(wsConnectedCount)})`}
              className="border-border bg-card text-foreground hover:bg-accent focus-visible:ring-ring relative mt-1 flex size-8 cursor-pointer items-center justify-center rounded-full border text-[11px] font-semibold focus-visible:ring-2 focus-visible:outline-none">
              {userInitials}
              <span
                className={cn(
                  'absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-rail',
                  wsConnectedCount > 0 ? 'bg-emerald-500' : 'bg-zinc-500',
                )}
              />
            </PopoverTrigger>
            <PopoverContent sideOffset={10} className="w-64 p-2.5">
              <div className="space-y-2.5">
                <div className="border-border flex items-center justify-between gap-2 border-b pb-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">{session.userEmail}</div>
                    <div className="text-muted-foreground inline-flex items-center gap-1 text-[10px]">
                      <ShieldCheck className="text-primary size-3" />
                      <span>{session.authMode === 'cloudflare-access' ? t.auth.zeroTrustMode : t.auth.localDevMode}</span>
                    </div>
                  </div>
                  <Badge variant="muted">{t.auth.liveCount(wsConnectedCount)}</Badge>
                </div>

                <div className="space-y-1">
                  <div className="text-muted-foreground inline-flex items-center gap-1 px-1 text-[10px] font-semibold tracking-wider uppercase">
                    <Globe className="size-3" />
                    <span>{t.auth.language}</span>
                  </div>
                  <div className="bg-secondary grid grid-cols-3 gap-1 rounded-lg p-0.5">
                    {LOCALE_OPTIONS.map(opt => (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => onChangeLocale(opt.code)}
                        className={cn(
                          'cursor-pointer rounded-md py-1 text-[11px] font-medium transition-colors',
                          locale === opt.code ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground',
                        )}>
                        {opt.short}
                      </button>
                    ))}
                  </div>
                </div>

                {session.devSwitchableUsers && session.devSwitchableUsers.length > 1 && (
                  <div className="border-border space-y-1 border-t pt-2">
                    <div className="text-muted-foreground px-1 text-[10px] font-semibold tracking-wider uppercase">{t.auth.switchSimulatedUser}</div>
                    {session.devSwitchableUsers.map(u => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => onSwitchDevUser(u)}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-xs transition-colors hover:bg-accent',
                          u === session.userEmail && 'bg-primary/10 font-medium text-primary',
                        )}>
                        <span className="truncate">{u}</span>
                        {u === session.userEmail && <span>●</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </nav>

      {/* Secondary Mail Navigation Drawer (Gmail / Spark Folder Panel) */}
      {!sidebarCollapsed && activeModule === 'mail' && (
        <aside className="border-sidebar-border bg-sidebar text-sidebar-foreground flex h-full w-56 flex-col border-r">
          <div className="flex items-center justify-between px-3.5 pt-3.5 pb-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight">
                {selectedAccount === 'all' ? t.nav.unifiedMail : (session.accounts.find(a => a.email === selectedAccount)?.displayName ?? selectedAccount)}
              </div>
              <div className="text-muted-foreground truncate text-[11px]">
                {selectedAccount === 'all' ? t.nav.accountsConnected(session.accounts.length) : selectedAccount}
              </div>
            </div>
            <Button variant="ghost" size="icon-sm" onClick={onToggleSidebar} aria-label={t.nav.collapseFolderPanel}>
              <PanelLeftClose className="size-3.5" />
            </Button>
          </div>

          <div className="space-y-2.5 px-3 py-2">
            <Button onClick={onOpenCompose} disabled={!canComposeAny} className="h-9 w-full justify-start gap-2.5 rounded-xl px-3.5 shadow-sm">
              <PenSquare className="size-4" />
              <span>{t.nav.compose}</span>
              <kbd className="ml-auto rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px]">C</kbd>
            </Button>

            {/* Spark Smart vs Classic Inbox Switch */}
            <div className="bg-secondary grid grid-cols-2 gap-1 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => onChangeInboxMode('smart')}
                className={cn(
                  'flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors',
                  inboxMode === 'smart' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground',
                )}>
                <Sparkles className="text-primary size-3" />
                <span>{t.nav.smart}</span>
              </button>
              <button
                type="button"
                onClick={() => onChangeInboxMode('classic')}
                className={cn(
                  'flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-[11px] font-medium transition-colors',
                  inboxMode === 'classic' ? 'bg-card text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground',
                )}>
                <Inbox className="size-3" />
                <span>{t.nav.classic}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-2.5 py-2">
            {/* Core Smart Views */}
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => onSelectView({folder: 'INBOX', starredOnly: false, unreadOnly: false})}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors',
                  selectedFolder === 'INBOX' && !starredOnly && !unreadOnly
                    ? 'bg-accent font-semibold text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}>
                <Inbox className="text-primary size-3.5" />
                <span>{t.folders.inbox}</span>
                {selectedAccount !== 'all' && (folders.find(f => f.specialUse === 'inbox')?.unreadMessages ?? 0) > 0 && (
                  <span className="text-primary ml-auto font-mono text-[11px] font-semibold">
                    {folders.find(f => f.specialUse === 'inbox')?.unreadMessages}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => onSelectView({folder: selectedFolder, starredOnly: true, unreadOnly: false})}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors',
                  starredOnly ? 'bg-accent font-semibold text-accent-foreground' : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}>
                <Pin className="size-3.5 text-amber-500" />
                <span>{t.folders.pinned}</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectView({folder: 'INBOX', starredOnly: false, unreadOnly: true})}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors',
                  unreadOnly && !starredOnly
                    ? 'bg-accent font-semibold text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}>
                <Mail className="size-3.5 text-sky-500" />
                <span>{t.folders.unread}</span>
              </button>

              {selectedAccount !== 'all' &&
                folders
                  .filter(f => f.specialUse !== 'inbox')
                  .map(folder => {
                    const Icon = iconForFolder(folder)
                    const active = !starredOnly && !unreadOnly && selectedFolder === folder.path
                    const displayLabel = formatLocalizedFolderName(folder, t)
                    return (
                      <button
                        key={folder.path}
                        type="button"
                        onClick={() => onSelectView({folder: folder.path, starredOnly: false, unreadOnly: false})}
                        className={cn(
                          'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors',
                          active ? 'bg-accent font-semibold text-accent-foreground' : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                        )}>
                        <Icon className="size-3.5 shrink-0" />
                        <span className="truncate">{displayLabel}</span>
                        {folder.unreadMessages > 0 && <span className="text-muted-foreground ml-auto font-mono text-[10px]">{folder.unreadMessages}</span>}
                      </button>
                    )
                  })}
            </div>

            {/* Shared Team Inboxes (Spark Team Collaboration style) */}
            {sharedAccounts.length > 0 && (
              <div className="space-y-1 pt-1">
                <div className="text-muted-foreground px-2.5 text-[10px] font-semibold tracking-wider uppercase">{t.nav.teamInboxes}</div>
                {sharedAccounts.map(acc => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => onSelectAccount(acc.email)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                      selectedAccount === acc.email
                        ? 'bg-accent font-medium text-accent-foreground'
                        : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                    )}>
                    <span className="size-2 shrink-0 rounded-full" style={{backgroundColor: acc.color}} />
                    <span className="truncate">{acc.displayName}</span>
                    <Badge variant="outline" className="ml-auto text-[9px]">
                      {acc.role === 'viewer' ? t.nav.roleViewBadge : t.nav.roleTeamBadge}
                    </Badge>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="border-sidebar-border border-t px-3 py-2.5">
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="border-border/80 bg-card/70 text-muted-foreground hover:bg-card hover:text-foreground flex w-full cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition-colors">
              <span className="inline-flex items-center gap-1.5">
                <Command className="size-3" />
                <span>{t.nav.commandCenter}</span>
              </span>
              <kbd className="font-mono text-[10px]">⌘K</kbd>
            </button>
          </div>
        </aside>
      )}

      {sidebarCollapsed && activeModule === 'mail' && (
        <div className="hidden" aria-hidden>
          <PanelLeftOpen />
        </div>
      )}
    </div>
  )
}
