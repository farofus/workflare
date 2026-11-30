import {useMemo, useRef, useState} from 'react'

import {useQuery} from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCheck,
  ChevronDown,
  Command,
  CornerUpLeft,
  CornerUpRight,
  Download,
  Eye,
  Mail,
  MailOpen,
  Paperclip,
  Pin,
  ReplyAll,
  Send,
  ShieldAlert,
  Trash2,
  UserCheck,
} from 'lucide-react'

import {Badge} from '@/client/components/ui/Badge'
import {Button} from '@/client/components/ui/Button'
import {Textarea} from '@/client/components/ui/Input'
import {formatMessageTimestamp, useI18n} from '@/client/i18n'
import {buildAttachmentDownloadUrl, fetchMessageDetail} from '@/client/lib/api'
import {cn} from '@/client/lib/cn'
import {buildSandboxedEmailDocument} from '@/client/lib/sanitize-email'
import {avatarColorForEmail, initialsForAddress, type MailThread} from '@/client/lib/threads'
import type {AccessibleAccountSummary, AccountRole} from '@/shared/config'
import type {MailAddress, MessageDetail, MessageSummary, SendMailInput} from '@/shared/types'

interface MessageReaderPaneProps {
  thread: MailThread | undefined
  accountRole: AccountRole | undefined
  accountSummary: AccessibleAccountSummary | undefined
  showBackButton: boolean
  onBack: () => void
  theme: 'dark' | 'light'
  isSendingInline: boolean
  onArchiveThread: (thread: MailThread) => void
  onTrashThread: (thread: MailThread) => void
  onDeletePermanent: (msg: MessageSummary) => void
  onToggleReadThread: (thread: MailThread) => void
  onTogglePinThread: (thread: MailThread) => void
  onOpenPopoutReply: (detail: MessageDetail, replyAll: boolean, draftText?: string) => void
  onForward: (detail: MessageDetail) => void
  onSendInlineReply: (input: SendMailInput) => Promise<void>
}

function formatAddrList(list: MailAddress[]): string {
  return list.map(a => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ')
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function AutoSizingEmailFrame({srcDoc, title}: {srcDoc: string; title: string}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [height, setHeight] = useState(220)

  const syncHeight = () => {
    const doc = iframeRef.current?.contentDocument
    if (!doc) return
    const next = Math.max(80, Math.min(4000, doc.documentElement.scrollHeight + 12))
    setHeight(next)
  }

  return (
    <iframe
      ref={iframeRef}
      title={title}
      sandbox="allow-same-origin"
      srcDoc={srcDoc}
      onLoad={syncHeight}
      style={{height: `${height}px`}}
      className="w-full border-0 bg-transparent transition-[height] duration-100"
    />
  )
}

function ThreadMessageCard({
  msg,
  isLatest,
  defaultExpanded,
  theme,
  canMutate,
  onReply,
  onForward,
}: {
  msg: MessageSummary
  isLatest: boolean
  defaultExpanded: boolean
  theme: 'dark' | 'light'
  canMutate: boolean
  onReply: (detail: MessageDetail, replyAll: boolean) => void
  onForward: (detail: MessageDetail) => void
}) {
  const {locale, t} = useI18n()
  const [expanded, setExpanded] = useState(defaultExpanded || isLatest)
  const [allowRemoteImages, setAllowRemoteImages] = useState(false)
  const avatarBg = avatarColorForEmail(msg.from.address)

  const detailQuery = useQuery({
    queryKey: ['message-detail', msg.accountEmail, msg.folder, msg.uid],
    queryFn: () => fetchMessageDetail(msg.accountEmail, msg.folder, msg.uid),
    enabled: expanded,
  })

  const detail = detailQuery.data
  const sanitizedHtml = useMemo(() => {
    if (!detail?.html) return undefined
    return buildSandboxedEmailDocument(detail.html, {allowRemoteImages, theme})
  }, [detail, allowRemoteImages, theme])

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="border-border bg-card/65 hover:bg-card flex w-full cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors">
        <span
          style={{backgroundColor: avatarBg}}
          className="flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white">
          {initialsForAddress(msg.from)}
        </span>
        <span className="text-foreground w-40 shrink-0 truncate text-xs font-semibold">{msg.from.name || msg.from.address}</span>
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{msg.snippet || msg.subject}</span>
        {msg.hasAttachments && <Paperclip className="text-muted-foreground size-3.5 shrink-0" />}
        <span className="text-muted-foreground shrink-0 font-mono text-[11px]">{formatMessageTimestamp(msg.date, locale, 'short')}</span>
      </button>
    )
  }

  return (
    <article className="border-border bg-card overflow-hidden rounded-2xl border shadow-2xs">
      {/* Card Header */}
      <div
        onClick={() => {
          if (!isLatest) setExpanded(false)
        }}
        className={cn('flex items-start justify-between gap-3 border-b border-border/60 px-5 py-3.5', !isLatest && 'cursor-pointer hover:bg-accent/30')}>
        <div className="flex min-w-0 items-start gap-3">
          <span
            style={{backgroundColor: avatarBg}}
            className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white">
            {initialsForAddress(msg.from)}
          </span>
          <div className="min-w-0 space-y-0.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-foreground font-semibold">{msg.from.name || msg.from.address}</span>
              {msg.from.name && <span className="text-muted-foreground">&lt;{msg.from.address}&gt;</span>}
              {msg.sentByUser && (
                <Badge variant="default" className="gap-1">
                  <UserCheck className="size-3" />
                  {t.reader.sentBy(msg.sentByUser)}
                </Badge>
              )}
            </div>
            <div className="text-muted-foreground truncate">
              <span>
                {t.reader.toPrefix} {formatAddrList(msg.to) || t.reader.me}
              </span>
              {msg.cc.length > 0 && (
                <span className="ml-2">
                  · {t.reader.ccPrefix} {formatAddrList(msg.cc)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5" onClick={e => e.stopPropagation()}>
          <time className="text-muted-foreground mr-1 font-mono text-[11px]">{formatMessageTimestamp(msg.date, locale, 'full')}</time>
          {detail && canMutate && (
            <>
              <Button variant="ghost" size="icon-sm" title={t.reader.reply} onClick={() => onReply(detail, false)}>
                <CornerUpLeft className="size-3.5" />
              </Button>
              <Button variant="ghost" size="icon-sm" title={t.reader.forward} onClick={() => onForward(detail)}>
                <CornerUpRight className="size-3.5" />
              </Button>
            </>
          )}
          {!isLatest && (
            <Button variant="ghost" size="icon-sm" title={t.reader.collapseMessage} onClick={() => setExpanded(false)}>
              <ChevronDown className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Privacy Banner */}
      {sanitizedHtml && sanitizedHtml.blockedRemoteCount > 0 && !allowRemoteImages && (
        <div className="border-border/60 bg-secondary/50 flex items-center justify-between gap-3 border-b px-5 py-2 text-xs">
          <span className="text-muted-foreground inline-flex items-center gap-2">
            <ShieldAlert className="text-primary size-3.5" />
            {t.reader.blockedRemoteImages(sanitizedHtml.blockedRemoteCount)}
          </span>
          <Button variant="outline" size="sm" onClick={() => setAllowRemoteImages(true)} className="h-6 px-2.5 text-[11px]">
            <Eye className="size-3" />
            <span>{t.reader.loadImages}</span>
          </Button>
        </div>
      )}

      {/* Attachments */}
      {detail && detail.attachments.length > 0 && (
        <div className="border-border/60 bg-background/40 flex flex-wrap gap-2 border-b px-5 py-2.5">
          {detail.attachments.map(att => (
            <a
              key={att.index}
              href={buildAttachmentDownloadUrl(detail.accountEmail, detail.folder, detail.uid, att.index)}
              download={att.filename}
              className="border-border bg-card text-foreground hover:bg-accent inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors">
              <Paperclip className="text-primary size-3" />
              <span className="max-w-44 truncate">{att.filename}</span>
              <span className="text-muted-foreground font-mono text-[10px]">{formatByteSize(att.size)}</span>
              <Download className="text-muted-foreground size-3" />
            </a>
          ))}
        </div>
      )}

      {/* Message Body */}
      <div className="px-5 py-4">
        {detailQuery.isLoading && !detail ? (
          <div className="space-y-2.5 py-3">
            <div className="bg-muted h-3.5 w-2/3 animate-pulse rounded" />
            <div className="bg-muted h-3.5 w-full animate-pulse rounded" />
            <div className="bg-muted h-3.5 w-4/5 animate-pulse rounded" />
          </div>
        ) : sanitizedHtml ? (
          <AutoSizingEmailFrame srcDoc={sanitizedHtml.srcDoc} title={t.reader.messageIframeTitle(msg.uid)} />
        ) : (
          <pre className="text-foreground font-sans text-sm leading-relaxed whitespace-pre-wrap">
            {detail?.textContent || msg.snippet || t.reader.emptyBody}
          </pre>
        )}
      </div>
    </article>
  )
}

function InlineQuickReply({
  latest,
  accountSummary,
  isSending,
  onSend,
  onPopout,
  onForward,
}: {
  latest: MessageSummary
  accountSummary: AccessibleAccountSummary
  isSending: boolean
  onSend: (input: SendMailInput) => Promise<void>
  onPopout: (replyAll: boolean, draftText: string) => void
  onForward: () => void
}) {
  const {t} = useI18n()
  const [active, setActive] = useState(false)
  const [replyAll, setReplyAll] = useState(false)
  const [fromEmail, setFromEmail] = useState(accountSummary.email)
  const [body, setBody] = useState('')

  const latestDetailQuery = useQuery({
    queryKey: ['message-detail', latest.accountEmail, latest.folder, latest.uid],
    queryFn: () => fetchMessageDetail(latest.accountEmail, latest.folder, latest.uid),
  })

  if (!active) {
    return (
      <div className="border-border bg-card flex items-center gap-2 rounded-2xl border p-2.5 shadow-2xs">
        <button
          type="button"
          onClick={() => {
            setReplyAll(false)
            setActive(true)
          }}
          className="text-muted-foreground hover:bg-accent/60 hover:text-foreground flex flex-1 cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition-colors">
          <CornerUpLeft className="text-primary size-3.5" />
          <span>{t.reader.replyToPlaceholder(latest.from.name || latest.from.address)}</span>
        </button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setReplyAll(true)
            setActive(true)
          }}>
          <ReplyAll className="size-3.5" />
          <span>{t.reader.replyAll}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={onForward} disabled={!latestDetailQuery.data}>
          <CornerUpRight className="size-3.5" />
          <span>{t.reader.forward}</span>
        </Button>
      </div>
    )
  }

  const recipientTo = [latest.from.address]
  const recipientCc = replyAll
    ? [...latest.to, ...latest.cc]
        .map(a => a.address)
        .filter(addr => addr.toLowerCase() !== accountSummary.email.toLowerCase() && addr.toLowerCase() !== latest.from.address.toLowerCase())
    : []

  const submitQuickReply = async () => {
    if (!body.trim()) return
    const subj = /^re:/i.test(latest.subject) ? latest.subject : `Re: ${latest.subject}`
    await onSend({
      accountEmail: accountSummary.email,
      fromEmail,
      to: recipientTo,
      cc: recipientCc,
      bcc: [],
      subject: subj,
      textBody: body,
      inReplyTo: latest.messageId,
      references: [...latest.references, latest.messageId],
      attachments: [],
    })
    setBody('')
    setActive(false)
  }

  return (
    <div className="border-primary/35 bg-card space-y-3 rounded-2xl border p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="text-muted-foreground flex items-center gap-2">
          <CornerUpLeft className="text-primary size-3.5" />
          <span>{t.reader.toLabel}</span>
          <span className="text-foreground font-medium">{recipientTo.join(', ')}</span>
          {recipientCc.length > 0 && (
            <span>
              · {t.reader.ccLabel} {recipientCc.join(', ')}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {accountSummary.identities.length > 1 && (
            <select
              value={fromEmail}
              onChange={e => setFromEmail(e.target.value)}
              className="border-border bg-background text-foreground rounded-md border px-2 py-1 text-[11px]">
              {accountSummary.identities.map(id => (
                <option key={id.email} value={id.email}>
                  {t.reader.fromOption(id.email)}
                </option>
              ))}
            </select>
          )}
          <Button variant="ghost" size="sm" onClick={() => onPopout(replyAll, body)} title={t.reader.openFullComposer}>
            <ArrowUpRight className="size-3.5" />
            <span>{t.reader.popOut}</span>
          </Button>
        </div>
      </div>

      <Textarea
        value={body}
        onChange={e => setBody(e.target.value)}
        onKeyDown={e => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault()
            void submitQuickReply()
          }
        }}
        placeholder={t.reader.writeReplyPlaceholder}
        className="border-border/70 bg-background/60 min-h-28 text-sm"
        autoFocus
      />

      <div className="flex items-center justify-between">
        <span className="text-muted-foreground text-[11px]">{t.reader.pressCmdEnter}</span>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setActive(false)} disabled={isSending}>
            {t.reader.cancel}
          </Button>
          <Button size="sm" onClick={() => void submitQuickReply()} disabled={isSending || !body.trim()}>
            <Send className="size-3.5" />
            <span>{isSending ? t.reader.sending : t.reader.sendReply}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}

export function MessageReaderPane({
  thread,
  accountRole,
  accountSummary,
  showBackButton,
  onBack,
  theme,
  isSendingInline,
  onArchiveThread,
  onTrashThread,
  onDeletePermanent,
  onToggleReadThread,
  onTogglePinThread,
  onOpenPopoutReply,
  onForward,
  onSendInlineReply,
}: MessageReaderPaneProps) {
  const {t} = useI18n()
  const canMutate = accountRole === 'admin' || accountRole === 'member'
  const canDeletePermanent = accountRole === 'admin'

  const latestMsg = thread?.latestMessage
  const latestDetailQuery = useQuery({
    queryKey: ['message-detail', latestMsg?.accountEmail, latestMsg?.folder, latestMsg?.uid],
    queryFn: () => {
      if (!latestMsg) throw new Error('No message')
      return fetchMessageDetail(latestMsg.accountEmail, latestMsg.folder, latestMsg.uid)
    },
    enabled: Boolean(latestMsg),
  })

  if (!thread || !latestMsg) {
    return (
      <main className="bg-background flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="border-border bg-card text-primary flex size-12 items-center justify-center rounded-2xl border shadow-2xs">
          <Mail className="size-5" />
        </div>
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">{t.reader.emptySelectTitle}</h3>
          <p className="text-muted-foreground max-w-sm text-xs">
            {t.reader.emptyShortcutsLead} <kbd className="rounded border px-1 font-mono">J</kbd> / <kbd className="rounded border px-1 font-mono">K</kbd>,{' '}
            {t.reader.emptyShortcutsDone} <kbd className="rounded border px-1 font-mono">E</kbd>, {t.reader.emptyShortcutsPin}{' '}
            <kbd className="rounded border px-1 font-mono">S</kbd>, {t.reader.emptyShortcutsOrPress}{' '}
            <kbd className="inline-flex items-center gap-0.5 rounded border px-1 font-mono">
              <Command className="size-2.5" />K
            </kbd>{' '}
            {t.reader.emptyShortcutsCommand}
          </p>
        </div>
      </main>
    )
  }

  const isUnread = thread.unreadCount > 0

  return (
    <main className="bg-background flex flex-1 flex-col overflow-hidden">
      {/* Sticky Conversation Action Bar */}
      <div className="border-border bg-card/60 flex items-center justify-between gap-2 border-b px-5 py-2.5 backdrop-blur-xs">
        <div className="flex items-center gap-1">
          {showBackButton && (
            <Button variant="ghost" size="sm" onClick={onBack} className="mr-1">
              <ArrowLeft className="size-4" />
              <span>{t.reader.back}</span>
            </Button>
          )}

          <Button variant="secondary" size="sm" disabled={!canMutate} onClick={() => onArchiveThread(thread)} title={t.list.doneArchiveShortcut}>
            <CheckCheck className="size-4 text-emerald-500" />
            <span>{t.reader.done}</span>
          </Button>

          <Button variant="ghost" size="sm" disabled={!canMutate} onClick={() => onTogglePinThread(thread)} title={t.list.pinShortcut}>
            <Pin className={cn('size-4', thread.isStarred && 'fill-amber-500 text-amber-500')} />
            <span>{thread.isStarred ? t.reader.pinned : t.reader.pin}</span>
          </Button>

          <Button variant="ghost" size="sm" disabled={!canMutate} onClick={() => onToggleReadThread(thread)} title={t.list.markReadShortcut}>
            {isUnread ? <MailOpen className="size-4" /> : <Mail className="size-4" />}
            <span>{isUnread ? t.reader.markRead : t.reader.unread}</span>
          </Button>

          {latestMsg.folder.toLowerCase() === 'trash' && canDeletePermanent ? (
            <Button variant="ghost" size="sm" onClick={() => onDeletePermanent(latestMsg)} className="text-destructive hover:text-destructive">
              <Trash2 className="size-4" />
              <span>{t.reader.deleteForever}</span>
            </Button>
          ) : (
            <Button variant="ghost" size="sm" disabled={!canMutate} onClick={() => onTrashThread(thread)}>
              <Trash2 className="size-4" />
              <span>{t.reader.trash}</span>
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {accountRole === 'viewer' && <Badge variant="outline">{t.reader.viewOnly}</Badge>}
          <span className="border-border bg-card inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium">
            <span className="size-2 rounded-full" style={{backgroundColor: thread.accountColor}} />
            {thread.accountEmail}
          </span>
        </div>
      </div>

      {/* Scrollable Conversation Thread Canvas */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-4xl space-y-4 pb-10">
          {/* Subject Banner */}
          <div className="flex flex-wrap items-center gap-2.5 px-1 pb-1">
            <h1 className="text-foreground text-xl font-semibold tracking-tight">{thread.subject}</h1>
            {thread.messages.length > 1 && (
              <Badge variant="secondary" className="font-mono">
                {t.reader.messagesCount(thread.messages.length)}
              </Badge>
            )}
          </div>

          {/* Stacked Thread Message Cards */}
          <div className="space-y-3">
            {thread.messages.map((msg, idx) => (
              <ThreadMessageCard
                key={`${msg.folder}:${msg.uid}`}
                msg={msg}
                isLatest={idx === thread.messages.length - 1}
                defaultExpanded={!msg.seen || idx === thread.messages.length - 1}
                theme={theme}
                canMutate={canMutate}
                onReply={(detail, replyAll) => onOpenPopoutReply(detail, replyAll)}
                onForward={onForward}
              />
            ))}
          </div>

          {/* Inline Reply Bar (Spark / Gmail style) */}
          {canMutate && accountSummary && (
            <InlineQuickReply
              key={thread.id}
              latest={latestMsg}
              accountSummary={accountSummary}
              isSending={isSendingInline}
              onSend={onSendInlineReply}
              onPopout={(replyAll, draftText) => {
                if (latestDetailQuery.data) {
                  onOpenPopoutReply(latestDetailQuery.data, replyAll, draftText)
                }
              }}
              onForward={() => {
                if (latestDetailQuery.data) {
                  onForward(latestDetailQuery.data)
                }
              }}
            />
          )}
        </div>
      </div>
    </main>
  )
}
