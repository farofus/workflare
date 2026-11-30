import {useMemo, useState} from 'react'
import type * as React from 'react'

import {useQuery} from '@tanstack/react-query'
import {Maximize2, Minimize2, Minus, Paperclip, Send, X} from 'lucide-react'
import {toast} from 'sonner'

import {Button} from '@/client/components/ui/Button'
import {Input, Textarea} from '@/client/components/ui/Input'
import {useI18n} from '@/client/i18n'
import {fetchContacts} from '@/client/lib/api'
import {cn} from '@/client/lib/cn'
import type {AccessibleAccountSummary} from '@/shared/config'
import type {ContactItem, OutboundAttachment, SendMailInput} from '@/shared/types'

export interface ComposeDraftInit {
  accountEmail: string
  fromEmail?: string
  to?: string
  cc?: string
  subject?: string
  textBody?: string
  inReplyTo?: string
  references?: string[]
}

interface ComposeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  writableAccounts: AccessibleAccountSummary[]
  initialDraft?: ComposeDraftInit
  isSending: boolean
  onSend: (input: SendMailInput) => Promise<void>
}

function parseInitialRecipients(raw?: string): string[] {
  if (!raw) return []
  return raw
    .split(/[,;\s]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  const bytes = new Uint8Array(buf)
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0)
  }
  return btoa(binary)
}

interface ContactEmailSuggestion {
  email: string
  fullName: string
  organization?: string
}

function RecipientChipsInput({
  label,
  recipients,
  onChange,
  placeholder,
  autoFocus,
  trailing,
  removeAriaFor,
  suggestionsPool,
}: {
  label: string
  recipients: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  autoFocus?: boolean
  trailing?: React.ReactNode
  removeAriaFor: (email: string) => string
  suggestionsPool: ContactEmailSuggestion[]
}) {
  const [draft, setDraft] = useState('')
  const [focused, setFocused] = useState(false)

  const matchingSuggestions = useMemo(() => {
    const q = draft.trim().toLowerCase()
    if (!q || !focused) return []
    return suggestionsPool
      .filter(
        s =>
          !recipients.includes(s.email) &&
          (s.email.toLowerCase().includes(q) || s.fullName.toLowerCase().includes(q) || (s.organization?.toLowerCase().includes(q) ?? false)),
      )
      .slice(0, 5)
  }, [draft, focused, recipients, suggestionsPool])

  const commitDraft = (raw: string) => {
    const parts = raw
      .split(/[,;\s]+/)
      .map(s => s.trim())
      .filter(Boolean)
    if (parts.length === 0) return
    const merged = [...new Set([...recipients, ...parts])]
    onChange(merged)
    setDraft('')
  }

  return (
    <div className="border-border/70 relative flex items-center gap-2 border-b py-1.5 text-xs">
      <span className="text-muted-foreground w-10 shrink-0 font-medium">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {recipients.map(email => (
          <span
            key={email}
            className="border-border bg-secondary text-foreground inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium">
            <span>{email}</span>
            <button
              type="button"
              aria-label={removeAriaFor(email)}
              onClick={() => onChange(recipients.filter(r => r !== email))}
              className="text-muted-foreground hover:text-foreground cursor-pointer">
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          type="text"
          value={draft}
          autoFocus={autoFocus}
          placeholder={recipients.length === 0 ? placeholder : ''}
          onFocus={() => setFocused(true)}
          onChange={e => setDraft(e.target.value)}
          onBlur={() => {
            setTimeout(() => setFocused(false), 120)
            if (draft.trim() && matchingSuggestions.length === 0) commitDraft(draft)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
              if (e.key === 'Enter' && matchingSuggestions[0] && !draft.includes('@')) {
                e.preventDefault()
                commitDraft(matchingSuggestions[0].email)
                return
              }
              if (draft.trim()) {
                e.preventDefault()
                commitDraft(draft)
              }
            } else if (e.key === 'Backspace' && !draft && recipients.length > 0) {
              onChange(recipients.slice(0, -1))
            }
          }}
          className="text-foreground placeholder:text-muted-foreground min-w-28 flex-1 bg-transparent py-0.5 text-xs focus:outline-none"
        />
      </div>
      {trailing}

      {matchingSuggestions.length > 0 && (
        <div className="border-border bg-popover absolute top-full right-0 left-10 z-50 mt-1 overflow-hidden rounded-xl border p-1 shadow-xl">
          {matchingSuggestions.map(s => (
            <button
              key={s.email}
              type="button"
              onMouseDown={ev => {
                ev.preventDefault()
                commitDraft(s.email)
              }}
              className="hover:bg-accent flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs">
              <span className="truncate font-medium">{s.fullName}</span>
              <span className="text-muted-foreground truncate font-mono text-[11px]">{s.email}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function DockedComposeCard({
  writableAccounts,
  initialDraft,
  isSending,
  onClose,
  onSend,
}: {
  writableAccounts: AccessibleAccountSummary[]
  initialDraft?: ComposeDraftInit
  isSending: boolean
  onClose: () => void
  onSend: (input: SendMailInput) => Promise<void>
}) {
  const {t} = useI18n()

  const hasAnyDav = writableAccounts.some(a => a.hasDav)
  const contactsQuery = useQuery({
    queryKey: ['contacts', 'all'],
    queryFn: () => fetchContacts({account: 'all'}),
    enabled: hasAnyDav,
  })
  const suggestionsPool = useMemo<ContactEmailSuggestion[]>(() => {
    const seen = new Set<string>()
    const list: ContactEmailSuggestion[] = []
    for (const c of (contactsQuery.data?.contacts ?? []) as ContactItem[]) {
      for (const em of c.emails) {
        const lower = em.value.toLowerCase()
        if (!seen.has(lower)) {
          seen.add(lower)
          list.push({
            email: em.value,
            fullName: c.fullName,
            ...(c.organization ? {organization: c.organization} : {}),
          })
        }
      }
    }
    return list
  }, [contactsQuery.data?.contacts])

  const senderOptions = writableAccounts.flatMap(acc =>
    acc.identities.map(id => ({
      key: `${acc.email}::${id.email}`,
      accountEmail: acc.email,
      fromEmail: id.email,
      label: `${id.displayName} <${id.email}>${acc.isShared ? ` · ${acc.email}` : ''}`,
    })),
  )

  const defaultAccount = initialDraft?.accountEmail ?? writableAccounts[0]?.email ?? ''
  const defaultFrom = initialDraft?.fromEmail ?? defaultAccount
  const matchingOption =
    senderOptions.find(o => o.accountEmail === defaultAccount && o.fromEmail === defaultFrom) ??
    senderOptions.find(o => o.accountEmail === defaultAccount) ??
    senderOptions[0]

  const [minimized, setMinimized] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [senderKey, setSenderKey] = useState(matchingOption?.key ?? '')
  const [toList, setToList] = useState<string[]>(() => parseInitialRecipients(initialDraft?.to))
  const [ccList, setCcList] = useState<string[]>(() => parseInitialRecipients(initialDraft?.cc))
  const [bccList, setBccList] = useState<string[]>([])
  const [showCcBcc, setShowCcBcc] = useState(Boolean(initialDraft?.cc))
  const [subject, setSubject] = useState(initialDraft?.subject ?? '')
  const [textBody, setTextBody] = useState(initialDraft?.textBody ?? '')
  const [attachments, setAttachments] = useState<OutboundAttachment[]>([])

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const next: OutboundAttachment[] = []
    for (const file of Array.from(files)) {
      if (file.size > 10 * 1024 * 1024) {
        toast.error(t.compose.fileTooLarge(file.name))
        continue
      }
      const base64Content = await fileToBase64(file)
      next.push({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64Content,
      })
    }
    setAttachments(prev => [...prev, ...next].slice(0, 10))
  }

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const [accountEmail, fromEmail] = senderKey.split('::')
    if (!accountEmail || !fromEmail) {
      toast.error(t.compose.selectSenderError)
      return
    }
    if (toList.length === 0) {
      toast.error(t.compose.missingRecipientError)
      return
    }

    await onSend({
      accountEmail,
      fromEmail,
      to: toList,
      cc: ccList,
      bcc: bccList,
      subject: subject.trim() || t.compose.noSubject,
      textBody,
      ...(initialDraft?.inReplyTo ? {inReplyTo: initialDraft.inReplyTo} : {}),
      references: initialDraft?.references ?? [],
      attachments,
    })
  }

  if (minimized) {
    return (
      <div className="border-border bg-popover fixed right-6 bottom-0 z-40 flex w-72 items-center justify-between rounded-t-xl border border-b-0 px-3.5 py-2.5 shadow-2xl">
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="text-foreground min-w-0 flex-1 cursor-pointer truncate text-left text-xs font-semibold">
          {subject.trim() || t.compose.newMessage}
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t.compose.restoreComposer}
            onClick={() => setMinimized(false)}
            className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded p-1">
            <Maximize2 className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={t.compose.discardDraft}
            onClick={onClose}
            className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded p-1">
            <X className="size-3.5" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      {expanded && <div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]" onClick={() => setExpanded(false)} />}
      <div
        className={cn(
          'fixed z-50 flex flex-col overflow-hidden border border-border bg-popover text-popover-foreground shadow-2xl transition-all duration-150',
          expanded
            ? 'inset-x-8 top-10 bottom-10 mx-auto max-w-3xl rounded-2xl'
            : 'right-6 bottom-0 h-[540px] w-[520px] max-w-[calc(100vw-2rem)] rounded-t-2xl border-b-0',
        )}>
        {/* Gmail Floating Header Bar */}
        <div className="border-border bg-secondary/70 flex items-center justify-between border-b px-4 py-2.5">
          <span className="truncate text-xs font-semibold">{subject.trim() || (initialDraft?.inReplyTo ? t.compose.replyTitle : t.compose.newMessage)}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              title={t.compose.minimize}
              aria-label={t.compose.minimize}
              onClick={() => {
                setExpanded(false)
                setMinimized(true)
              }}
              className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded p-1">
              <Minus className="size-3.5" />
            </button>
            <button
              type="button"
              title={expanded ? t.compose.dockToCorner : t.compose.expandComposer}
              aria-label={t.compose.toggleFullSize}
              onClick={() => setExpanded(prev => !prev)}
              className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded p-1">
              {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </button>
            <button
              type="button"
              title={t.compose.close}
              aria-label={t.compose.close}
              onClick={onClose}
              className="text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer rounded p-1">
              <X className="size-3.5" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={e => void handleSubmit(e)} className="flex flex-1 flex-col overflow-hidden px-4">
          <div className="border-border/70 flex items-center gap-2 border-b py-1.5 text-xs">
            <span className="text-muted-foreground w-10 shrink-0 font-medium">{t.compose.from}</span>
            <select
              value={senderKey}
              onChange={e => setSenderKey(e.target.value)}
              className="text-foreground flex-1 bg-transparent py-0.5 text-xs font-medium focus:outline-none">
              {senderOptions.map(opt => (
                <option key={opt.key} value={opt.key} className="bg-popover text-popover-foreground">
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <RecipientChipsInput
            label={t.compose.to}
            recipients={toList}
            onChange={setToList}
            placeholder={t.compose.addRecipientsPlaceholder}
            autoFocus={!initialDraft?.to}
            removeAriaFor={t.compose.removeRecipientAria}
            suggestionsPool={suggestionsPool}
            trailing={
              !showCcBcc ? (
                <button
                  type="button"
                  onClick={() => setShowCcBcc(true)}
                  className="text-muted-foreground hover:text-foreground shrink-0 cursor-pointer text-[11px] font-medium">
                  {t.compose.ccBccToggle}
                </button>
              ) : null
            }
          />

          {showCcBcc && (
            <>
              <RecipientChipsInput
                label={t.compose.cc}
                recipients={ccList}
                onChange={setCcList}
                placeholder={t.compose.ccRecipientsPlaceholder}
                removeAriaFor={t.compose.removeRecipientAria}
                suggestionsPool={suggestionsPool}
              />
              <RecipientChipsInput
                label={t.compose.bcc}
                recipients={bccList}
                onChange={setBccList}
                placeholder={t.compose.bccRecipientsPlaceholder}
                removeAriaFor={t.compose.removeRecipientAria}
                suggestionsPool={suggestionsPool}
              />
            </>
          )}

          <div className="border-border/70 border-b py-1">
            <Input
              value={subject}
              onChange={e => setSubject(e.target.value)}
              placeholder={t.compose.subjectPlaceholder}
              className="h-7 border-0 bg-transparent px-0 text-xs font-medium shadow-none focus-visible:ring-0"
            />
          </div>

          <Textarea
            value={textBody}
            onChange={e => setTextBody(e.target.value)}
            onKeyDown={e => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                void handleSubmit()
              }
            }}
            placeholder={t.compose.writeMessagePlaceholder}
            className="min-h-0 flex-1 resize-none border-0 bg-transparent px-0 py-3 text-sm leading-relaxed shadow-none focus-visible:ring-0"
          />

          {attachments.length > 0 && (
            <div className="border-border/60 flex flex-wrap gap-1.5 border-t py-2">
              {attachments.map((att, idx) => (
                <span
                  key={`${att.filename}-${idx}`}
                  className="border-border bg-secondary inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px]">
                  <Paperclip className="text-primary size-3" />
                  <span className="max-w-36 truncate">{att.filename}</span>
                  <button
                    type="button"
                    aria-label={t.compose.removeAttachmentAria}
                    onClick={() => setAttachments(prev => prev.filter((_, i) => i !== idx))}
                    className="text-muted-foreground hover:text-foreground cursor-pointer">
                    <X className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="border-border flex items-center justify-between border-t py-2.5">
            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" disabled={isSending} className="rounded-full px-4">
                <Send className="size-3.5" />
                <span>{isSending ? t.compose.sending : t.compose.send}</span>
              </Button>

              <label
                title={t.compose.attachFiles}
                className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-lg p-1.5 text-xs transition-colors">
                <Paperclip className="size-4" />
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={e => {
                    void handleAttachFiles(e.target.files)
                    e.target.value = ''
                  }}
                />
              </label>
            </div>

            <span className="text-muted-foreground font-mono text-[10px]">⌘↵</span>
          </div>
        </form>
      </div>
    </>
  )
}

export function ComposeDialog({open, onOpenChange, writableAccounts, initialDraft, isSending, onSend}: ComposeDialogProps) {
  if (!open) return null
  const formKey = `${initialDraft?.accountEmail ?? ''}:${initialDraft?.inReplyTo ?? ''}:${initialDraft?.subject ?? ''}`

  return (
    <DockedComposeCard
      key={formKey}
      writableAccounts={writableAccounts}
      initialDraft={initialDraft}
      isSending={isSending}
      onClose={() => onOpenChange(false)}
      onSend={onSend}
    />
  )
}
