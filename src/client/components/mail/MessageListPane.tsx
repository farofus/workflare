import {useState} from 'react'
import type * as React from 'react'

import {format, isThisYear, isToday} from 'date-fns'
import {
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Columns2,
  Mail,
  MailOpen,
  Paperclip,
  Pin,
  RefreshCw,
  Rows3,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'

import type {InboxMode} from '@/client/components/mail/AccountSidebar'
import {Badge} from '@/client/components/ui/Badge'
import {Button} from '@/client/components/ui/Button'
import {Input} from '@/client/components/ui/Input'
import {cn} from '@/client/lib/cn'
import {avatarColorForEmail, bucketSmartInbox, initialsForAddress, type MailThread} from '@/client/lib/threads'
import type {MessageSummary} from '@/shared/types'

export type ReadingLayout = 'split' | 'list'

interface MessageListPaneProps {
  title: string
  threads: MailThread[]
  inboxMode: InboxMode
  isInboxView: boolean
  readingLayout: ReadingLayout
  onChangeReadingLayout: (layout: ReadingLayout) => void
  isLoading: boolean
  isSyncing: boolean
  selectedThreadId?: string
  selectedIds: Set<string>
  onToggleSelectId: (threadId: string) => void
  onClearSelection: () => void
  showAccountBadge: boolean
  searchQuery: string
  onSearchChange: (q: string) => void
  onSelectThread: (thread: MailThread) => void
  onArchiveThread: (thread: MailThread) => void
  onTrashThread: (thread: MailThread) => void
  onTogglePinThread: (thread: MailThread) => void
  onToggleReadThread: (thread: MailThread) => void
  onBulkAction: (action: 'archive' | 'trash' | 'markRead' | 'star') => void
  onSync: () => void
  searchInputRef: React.RefObject<HTMLInputElement | null>
}

export function messageIdentityKey(msg: Pick<MessageSummary, 'accountEmail' | 'folder' | 'uid'>): string {
  return `${msg.accountEmail}::${msg.folder}::${msg.uid}`
}

function formatThreadTime(ts: number): string {
  const d = new Date(ts)
  if (isToday(d)) return format(d, 'HH:mm')
  if (isThisYear(d)) return format(d, 'MMM d')
  return format(d, 'yyyy-MM-dd')
}

export function MessageListPane({
  title,
  threads,
  inboxMode,
  isInboxView,
  readingLayout,
  onChangeReadingLayout,
  isLoading,
  isSyncing,
  selectedThreadId,
  selectedIds,
  onToggleSelectId,
  onClearSelection,
  showAccountBadge,
  searchQuery,
  onSearchChange,
  onSelectThread,
  onArchiveThread,
  onTrashThread,
  onTogglePinThread,
  onToggleReadThread,
  onBulkAction,
  onSync,
  searchInputRef,
}: MessageListPaneProps) {
  const [collapsedBuckets, setCollapsedBuckets] = useState<Record<string, boolean>>({})
  const hasSelection = selectedIds.size > 0
  const useSmartSections = inboxMode === 'smart' && isInboxView && !searchQuery.trim()
  const buckets = useSmartSections ? bucketSmartInbox(threads) : undefined

  const toggleBucket = (key: string) => {
    setCollapsedBuckets(prev => ({...prev, [key]: !prev[key]}))
  }

  const toggleOperatorChip = (op: string) => {
    const tokens = searchQuery.trim().split(/\s+/).filter(Boolean)
    if (tokens.includes(op)) {
      onSearchChange(tokens.filter(t => t !== op).join(' '))
    } else {
      onSearchChange([...tokens, op].join(' '))
    }
  }

  const renderThreadRow = (thread: MailThread) => {
    const isSelected = thread.id === selectedThreadId
    const isChecked = selectedIds.has(thread.id)
    const isUnread = thread.unreadCount > 0
    const primarySender = thread.latestMessage.from
    const avatarBg = avatarColorForEmail(primarySender.address)
    const participantNames = thread.participants.map(p => p.name?.split(' ')[0] || p.address.split('@')[0]).join(', ')

    return (
      <div
        key={thread.id}
        role="button"
        tabIndex={0}
        onClick={() => onSelectThread(thread)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onSelectThread(thread)
          }
        }}
        className={cn(
          'group relative flex cursor-pointer items-start gap-3 px-3.5 py-2.5 transition-colors duration-100 outline-none focus-visible:bg-accent/70',
          isChecked ? 'bg-primary/8' : isSelected ? 'bg-accent' : isUnread ? 'bg-card/80 hover:bg-accent/55' : 'bg-transparent hover:bg-accent/45',
        )}>
        {/* Unread left edge indicator */}
        {isUnread && <span className="bg-primary absolute top-2.5 bottom-2.5 left-0 w-0.5 rounded-r" />}

        {/* Avatar that morphs into Gmail/Spark Checkbox on hover or selection */}
        <button
          type="button"
          aria-label={isChecked ? 'Deselect conversation' : 'Select conversation'}
          onClick={ev => {
            ev.stopPropagation()
            onToggleSelectId(thread.id)
          }}
          className="focus-visible:ring-ring relative mt-0.5 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none">
          <span
            style={{backgroundColor: avatarBg}}
            className={cn(
              'flex size-8 items-center justify-center rounded-full text-[11px] font-semibold text-white transition-opacity duration-100',
              isChecked ? 'opacity-0' : 'group-hover:opacity-0',
            )}>
            {initialsForAddress(primarySender)}
          </span>
          <span
            className={cn(
              'absolute inset-0 flex items-center justify-center rounded-full border transition-opacity duration-100',
              isChecked
                ? 'border-primary bg-primary text-primary-foreground opacity-100'
                : 'border-border bg-card text-muted-foreground opacity-0 group-hover:opacity-100',
            )}>
            <Check className="size-3.5" />
          </span>
        </button>

        {/* Thread Body */}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span className={cn('truncate text-xs', isUnread ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground')}>{participantNames}</span>

            {thread.messages.length > 1 && (
              <span className="bg-secondary py-0.2 text-muted-foreground rounded px-1.5 font-mono text-[10px] font-medium">{thread.messages.length}</span>
            )}

            {thread.isStarred && <Pin className="size-3 shrink-0 fill-amber-500 text-amber-500" />}
            {thread.hasAttachments && <Paperclip className="text-muted-foreground size-3 shrink-0" />}

            {/* Timestamp (fades out on hover to make room for Quick Actions) */}
            <span className="text-muted-foreground ml-auto shrink-0 font-mono text-[11px] transition-opacity duration-100 group-hover:opacity-0">
              {formatThreadTime(thread.latestMessage.date)}
            </span>
          </div>

          <div className="flex items-baseline gap-2">
            <span className={cn('truncate text-xs', isUnread ? 'font-semibold text-foreground' : 'font-normal text-foreground/85')}>{thread.subject}</span>
            {readingLayout === 'list' && thread.latestMessage.snippet && (
              <span className="text-muted-foreground hidden truncate text-xs lg:inline">— {thread.latestMessage.snippet}</span>
            )}
          </div>

          {readingLayout === 'split' && thread.latestMessage.snippet && (
            <p className="text-muted-foreground line-clamp-1 text-[11px]">{thread.latestMessage.snippet}</p>
          )}

          {(showAccountBadge || thread.sentByUsers.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {showAccountBadge && (
                <span className="bg-secondary text-secondary-foreground inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium">
                  <span className="size-1.5 rounded-full" style={{backgroundColor: thread.accountColor}} />
                  {thread.accountEmail}
                </span>
              )}
              {thread.sentByUsers[0] && (
                <Badge variant="outline" className="text-[10px]">
                  Replied by {thread.sentByUsers[0]}
                </Badge>
              )}
            </div>
          )}
        </div>

        {/* Gmail / Spark Hover Floating Quick Actions */}
        <div
          onClick={ev => ev.stopPropagation()}
          className="border-border bg-popover/95 pointer-events-none absolute top-2 right-2.5 flex items-center gap-0.5 rounded-lg border p-0.5 opacity-0 shadow-md backdrop-blur-xs transition-opacity duration-100 group-hover:pointer-events-auto group-hover:opacity-100">
          <button
            type="button"
            title="Done / Archive (E)"
            aria-label="Mark Done"
            onClick={() => onArchiveThread(thread)}
            className="text-muted-foreground cursor-pointer rounded-md p-1.5 transition-colors hover:bg-emerald-500/15 hover:text-emerald-500">
            <CheckCheck className="size-3.5" />
          </button>
          <button
            type="button"
            title={thread.isStarred ? 'Unpin (S)' : 'Pin to top (S)'}
            aria-label="Toggle Pin"
            onClick={() => onTogglePinThread(thread)}
            className={cn(
              'cursor-pointer rounded-md p-1.5 transition-colors hover:bg-amber-500/15 hover:text-amber-500',
              thread.isStarred ? 'text-amber-500' : 'text-muted-foreground',
            )}>
            <Pin className="size-3.5" />
          </button>
          <button
            type="button"
            title={isUnread ? 'Mark as Read (U)' : 'Mark as Unread (U)'}
            aria-label="Toggle Read"
            onClick={() => onToggleReadThread(thread)}
            className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded-md p-1.5 transition-colors">
            {isUnread ? <MailOpen className="size-3.5" /> : <Mail className="size-3.5" />}
          </button>
          <button
            type="button"
            title="Move to Trash"
            aria-label="Trash"
            onClick={() => onTrashThread(thread)}
            className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive cursor-pointer rounded-md p-1.5 transition-colors">
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>
    )
  }

  const renderBucketSection = (key: string, label: string, icon: React.ReactNode, items: MailThread[]) => {
    if (items.length === 0) return null
    const collapsed = Boolean(collapsedBuckets[key])
    return (
      <div key={key} className="border-border/60 border-b last:border-b-0">
        <button
          type="button"
          onClick={() => toggleBucket(key)}
          className="border-border/50 bg-background/95 text-muted-foreground hover:text-foreground sticky top-0 z-10 flex w-full cursor-pointer items-center gap-2 border-b px-3.5 py-1.5 text-left text-[11px] font-semibold tracking-wide uppercase backdrop-blur-xs">
          {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          {icon}
          <span>{label}</span>
          <Badge variant="muted" className="ml-auto font-mono text-[10px]">
            {items.length}
          </Badge>
        </button>
        {!collapsed && <div className="divide-border/50 divide-y">{items.map(renderThreadRow)}</div>}
      </div>
    )
  }

  return (
    <section
      className={cn(
        'relative flex h-full flex-col border-r border-border bg-background/50',
        readingLayout === 'split' ? 'w-[400px] shrink-0 xl:w-[430px]' : 'flex-1',
      )}>
      {/* Gmail / Spark Search & Toolbar Header */}
      <div className="border-border bg-card/60 space-y-2 border-b px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input
              ref={searchInputRef}
              value={searchQuery}
              onChange={e => onSearchChange(e.target.value)}
              placeholder={`Search in ${title} (/ or ⌘K)…`}
              className="border-border/80 bg-background h-8 rounded-xl pr-7 pl-8 text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => onSearchChange('')}
                className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5">
                <X className="size-3.5" />
              </button>
            )}
          </div>

          <div className="border-border bg-background flex items-center rounded-lg border p-0.5">
            <button
              type="button"
              title="Split pane view (Spark)"
              aria-label="Split pane view"
              onClick={() => onChangeReadingLayout('split')}
              className={cn(
                'cursor-pointer rounded-md p-1 transition-colors',
                readingLayout === 'split' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}>
              <Columns2 className="size-3.5" />
            </button>
            <button
              type="button"
              title="Full list view (Gmail)"
              aria-label="Full list view"
              onClick={() => onChangeReadingLayout('list')}
              className={cn(
                'cursor-pointer rounded-md p-1 transition-colors',
                readingLayout === 'list' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}>
              <Rows3 className="size-3.5" />
            </button>
          </div>

          <Button variant="ghost" size="icon-sm" onClick={onSync} disabled={isSyncing} aria-label="Sync mailbox">
            <RefreshCw className={cn('size-3.5', isSyncing && 'animate-spin text-primary')} />
          </Button>
        </div>

        {/* Quick Search Operator Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              {op: 'is:unread', label: 'Unread'},
              {op: 'is:pinned', label: 'Pinned'},
              {op: 'has:attachment', label: 'Attachments'},
            ] as const
          ).map(({op, label}) => {
            const active = searchQuery.toLowerCase().includes(op)
            return (
              <button
                key={op}
                type="button"
                onClick={() => toggleOperatorChip(op)}
                className={cn(
                  'cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors',
                  active ? 'border-primary/40 bg-primary/15 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}>
                {label}
              </button>
            )
          })}
          <span className="text-muted-foreground ml-auto text-[11px]">{threads.length} threads</span>
        </div>
      </div>

      {/* Thread Stream */}
      <div className="flex-1 overflow-y-auto pb-14">
        {isLoading ? (
          <div className="space-y-2.5 p-3.5">
            {[1, 2, 3, 4, 5, 6].map(n => (
              <div key={n} className="bg-card/70 flex animate-pulse items-start gap-3 rounded-xl p-3">
                <div className="bg-muted size-8 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="bg-muted h-3 w-1/3 rounded" />
                  <div className="bg-muted h-3 w-3/4 rounded" />
                  <div className="bg-muted/60 h-2.5 w-full rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : threads.length === 0 ? (
          <div className="flex h-72 flex-col items-center justify-center gap-2 px-6 text-center">
            <div className="border-border bg-card flex size-11 items-center justify-center rounded-2xl border text-emerald-500">
              <CheckCheck className="size-5" />
            </div>
            <p className="text-foreground text-sm font-semibold">{searchQuery ? 'No matching conversations' : "You're all caught up — Inbox Zero"}</p>
            <p className="text-muted-foreground max-w-xs text-xs">
              {searchQuery ? 'Try clearing a filter chip or searching across another folder.' : 'Enjoy the calm, or press ⌘K to jump anywhere in Workflare.'}
            </p>
          </div>
        ) : buckets ? (
          <>
            {renderBucketSection('pinned', 'Pinned', <Pin className="size-3 text-amber-500" />, buckets.pinned)}
            {renderBucketSection('unread', 'New & Unread', <Sparkles className="text-primary size-3" />, buckets.unread)}
            {renderBucketSection('seen', 'Seen', <MailOpen className="size-3" />, buckets.seen)}
          </>
        ) : (
          <div className="divide-border/50 divide-y">{threads.map(renderThreadRow)}</div>
        )}
      </div>

      {/* Spark Floating Multi-Select Bulk Action Bar */}
      {hasSelection && (
        <div className="border-border bg-popover/95 absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border px-3 py-1.5 shadow-xl backdrop-blur-md">
          <span className="text-primary px-1.5 text-xs font-semibold">{selectedIds.size} selected</span>
          <div className="bg-border mx-1 h-4 w-px" />
          <Button variant="ghost" size="sm" onClick={() => onBulkAction('archive')} className="h-7 px-2 text-xs">
            <CheckCheck className="size-3.5 text-emerald-500" />
            <span>Done</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onBulkAction('star')} className="h-7 px-2 text-xs">
            <Pin className="size-3.5 text-amber-500" />
            <span>Pin</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onBulkAction('markRead')} className="h-7 px-2 text-xs">
            <MailOpen className="size-3.5" />
            <span>Read</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onBulkAction('trash')} className="text-destructive hover:text-destructive h-7 px-2 text-xs">
            <Trash2 className="size-3.5" />
            <span>Trash</span>
          </Button>
          <button
            type="button"
            aria-label="Clear selection"
            onClick={onClearSelection}
            className="text-muted-foreground hover:bg-accent hover:text-foreground ml-1 cursor-pointer rounded-full p-1">
            <X className="size-3.5" />
          </button>
        </div>
      )}
    </section>
  )
}
