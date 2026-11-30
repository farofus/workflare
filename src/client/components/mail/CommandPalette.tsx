import {useMemo, useState} from 'react'
import type * as React from 'react'

import {Dialog as DialogPrimitive} from '@base-ui/react/dialog'
import {Calendar, Columns2, Globe, Inbox, Layers, Mail, Moon, PenSquare, Pin, RefreshCw, Rows3, Search, Sparkles, Sun, Users} from 'lucide-react'

import {LOCALE_OPTIONS, useI18n} from '@/client/i18n'
import {cn} from '@/client/lib/cn'
import type {AccessibleAccountSummary, SupportedLocale} from '@/shared/config'

export interface CommandItem {
  id: string
  group: string
  label: string
  shortcut?: string
  icon: React.ReactNode
  run: () => void
}

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  accounts: AccessibleAccountSummary[]
  canCompose: boolean
  theme: 'dark' | 'light'
  locale: SupportedLocale
  onChangeLocale: (locale: SupportedLocale) => void
  onCompose: () => void
  onSync: () => void
  onToggleInboxMode: () => void
  onToggleLayout: () => void
  onToggleTheme: () => void
  onNavigateView: (opts: {account?: string; folder?: string; starredOnly?: boolean; unreadOnly?: boolean}) => void
  onSelectModule: (mod: 'mail' | 'contacts' | 'calendar') => void
}

function CommandPaletteInner({
  accounts,
  canCompose,
  theme,
  locale,
  onChangeLocale,
  onClose,
  onCompose,
  onSync,
  onToggleInboxMode,
  onToggleLayout,
  onToggleTheme,
  onNavigateView,
  onSelectModule,
}: Omit<CommandPaletteProps, 'open' | 'onOpenChange'> & {onClose: () => void}) {
  const {t} = useI18n()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = []
    if (canCompose) {
      list.push({
        id: 'compose',
        group: t.commands.groupActions,
        label: t.commands.composeNew,
        shortcut: 'C',
        icon: <PenSquare className="text-primary size-4" />,
        run: onCompose,
      })
    }
    list.push(
      {
        id: 'sync',
        group: t.commands.groupActions,
        label: t.commands.syncNow,
        icon: <RefreshCw className="size-4" />,
        run: onSync,
      },
      {
        id: 'smart-mode',
        group: t.commands.groupActions,
        label: t.commands.toggleInboxMode,
        icon: <Sparkles className="text-primary size-4" />,
        run: onToggleInboxMode,
      },
      {
        id: 'layout',
        group: t.commands.groupActions,
        label: t.commands.switchLayout,
        icon: <Columns2 className="size-4" />,
        run: onToggleLayout,
      },
      {
        id: 'theme',
        group: t.commands.groupActions,
        label: theme === 'dark' ? t.commands.switchLight : t.commands.switchDark,
        icon: theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />,
        run: onToggleTheme,
      },
      {
        id: 'nav-unified',
        group: t.commands.groupNavigation,
        label: t.commands.goUnified,
        icon: <Layers className="text-primary size-4" />,
        run: () => onNavigateView({account: 'all', folder: 'INBOX', starredOnly: false, unreadOnly: false}),
      },
      {
        id: 'nav-pinned',
        group: t.commands.groupNavigation,
        label: t.commands.goPinned,
        icon: <Pin className="size-4 text-amber-500" />,
        run: () => onNavigateView({starredOnly: true, unreadOnly: false}),
      },
      {
        id: 'nav-unread',
        group: t.commands.groupNavigation,
        label: t.commands.filterUnread,
        icon: <Mail className="size-4 text-sky-500" />,
        run: () => onNavigateView({folder: 'INBOX', starredOnly: false, unreadOnly: true}),
      },
      {
        id: 'mod-contacts',
        group: t.commands.groupNavigation,
        label: t.commands.openContacts,
        icon: <Users className="size-4" />,
        run: () => onSelectModule('contacts'),
      },
      {
        id: 'mod-calendar',
        group: t.commands.groupNavigation,
        label: t.commands.openCalendar,
        icon: <Calendar className="size-4" />,
        run: () => onSelectModule('calendar'),
      },
    )

    for (const acc of accounts) {
      list.push({
        id: `acc-${acc.email}`,
        group: t.commands.groupAccounts,
        label: t.commands.switchAccount(acc.displayName, acc.email),
        icon: <Inbox className="size-4" style={{color: acc.color}} />,
        run: () => onNavigateView({account: acc.email, folder: 'INBOX', starredOnly: false, unreadOnly: false}),
      })
    }

    for (const opt of LOCALE_OPTIONS) {
      if (opt.code !== locale) {
        list.push({
          id: `lang-${opt.code}`,
          group: t.commands.groupLanguage,
          label: t.commands.switchLanguageTo(opt.label),
          shortcut: opt.short,
          icon: <Globe className="size-4" />,
          run: () => onChangeLocale(opt.code),
        })
      }
    }

    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(i => i.label.toLowerCase().includes(q) || i.group.toLowerCase().includes(q))
  }, [
    accounts,
    canCompose,
    locale,
    onChangeLocale,
    onCompose,
    onNavigateView,
    onSelectModule,
    onSync,
    onToggleInboxMode,
    onToggleLayout,
    onToggleTheme,
    query,
    t,
    theme,
  ])

  const clampedIndex = items.length === 0 ? 0 : Math.min(activeIndex, items.length - 1)

  return (
    <div className="overflow-hidden">
      <div className="border-border flex items-center gap-2.5 border-b px-4 py-3">
        <Search className="text-muted-foreground size-4" />
        <input
          type="text"
          value={query}
          autoFocus
          placeholder={t.commands.searchPlaceholder}
          onChange={e => {
            setQuery(e.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActiveIndex(i => (items.length === 0 ? 0 : (i + 1) % items.length))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActiveIndex(i => (items.length === 0 ? 0 : (i - 1 + items.length) % items.length))
            } else if (e.key === 'Enter' && items[clampedIndex]) {
              e.preventDefault()
              items[clampedIndex].run()
              onClose()
            }
          }}
          className="text-foreground placeholder:text-muted-foreground flex-1 bg-transparent text-sm focus:outline-none"
        />
        <kbd className="border-border text-muted-foreground rounded border px-1.5 py-0.5 font-mono text-[10px]">ESC</kbd>
      </div>

      <div className="max-h-80 overflow-y-auto p-2">
        {items.length === 0 ? (
          <div className="text-muted-foreground py-8 text-center text-xs">{t.commands.noMatching}</div>
        ) : (
          items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => {
                item.run()
                onClose()
              }}
              className={cn(
                'flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors',
                idx === clampedIndex ? 'bg-accent text-accent-foreground' : 'text-foreground/85 hover:bg-accent/50',
              )}>
              {item.icon}
              <span className="flex-1 font-medium">{item.label}</span>
              <span className="text-muted-foreground text-[10px]">{item.group}</span>
              {item.shortcut && (
                <kbd className="border-border bg-card text-muted-foreground rounded border px-1.5 py-0.5 font-mono text-[10px]">{item.shortcut}</kbd>
              )}
            </button>
          ))
        )}
      </div>

      <div className="border-border bg-secondary/40 text-muted-foreground flex items-center justify-between border-t px-4 py-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5">
          <Rows3 className="size-3" />
          <span>{t.commands.footerHint}</span>
        </span>
        <span>{t.commands.footerBrand}</span>
      </div>
    </div>
  )
}

export function CommandPalette({open, onOpenChange, ...rest}: CommandPaletteProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px]" />
        <DialogPrimitive.Popup className="border-border bg-popover text-popover-foreground fixed top-[18%] left-1/2 z-50 w-full max-w-lg -translate-x-1/2 overflow-hidden rounded-2xl border shadow-2xl outline-none">
          {open && <CommandPaletteInner {...rest} onClose={() => onOpenChange(false)} />}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
