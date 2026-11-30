import {useMemo, useState} from 'react'

import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query'
import {Building2, Copy, Mail, Pencil, Phone, Plus, RefreshCw, Search, Trash2, UserRound, Users, X} from 'lucide-react'
import {toast} from 'sonner'

import {ContactEditorDialog} from '@/client/components/contacts/ContactEditorDialog'
import {Badge} from '@/client/components/ui/Badge'
import {Button} from '@/client/components/ui/Button'
import {Input} from '@/client/components/ui/Input'
import {useWorkspace} from '@/client/context/WorkspaceContext'
import {useI18n} from '@/client/i18n'
import {fetchContacts, removeContact, saveContact} from '@/client/lib/api'
import {cn} from '@/client/lib/cn'
import {avatarColorForEmail, initialsForAddress} from '@/client/lib/threads'
import type {ContactItem, UpsertContactInput} from '@/shared/types'

const EMPTY_CONTACTS: ContactItem[] = []

interface ContactsWorkspaceProps {
  activeAccount: string
}

export function ContactsWorkspace({activeAccount}: ContactsWorkspaceProps) {
  const queryClient = useQueryClient()
  const {t} = useI18n()
  const {accounts, writableAccounts, openComposeWithDraft} = useWorkspace()

  const [searchQuery, setSearchQuery] = useState('')
  const [selectedHref, setSelectedHref] = useState<string | undefined>(undefined)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingContact, setEditingContact] = useState<ContactItem | undefined>(undefined)

  const davAccounts = useMemo(() => accounts.filter(a => a.hasDav), [accounts])
  const writableDavAccounts = useMemo(() => writableAccounts.filter(a => a.hasDav), [writableAccounts])

  const contactsQuery = useQuery({
    queryKey: ['contacts', activeAccount],
    queryFn: () => fetchContacts({account: activeAccount}),
    enabled: davAccounts.length > 0,
  })

  const syncMutation = useMutation({
    mutationFn: () => fetchContacts({account: activeAccount, sync: true}),
    onSuccess: data => {
      queryClient.setQueryData(['contacts', activeAccount], data)
      toast.success(t.dav.syncedToast)
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.syncFailed)
    },
  })

  const saveMutation = useMutation({
    mutationFn: (input: UpsertContactInput) => saveContact(input),
    onSuccess: res => {
      setEditorOpen(false)
      if (res.contact) {
        setSelectedHref(res.contact.href)
      }
      void queryClient.invalidateQueries({queryKey: ['contacts']})
      toast.success(t.dav.contacts.savedToast)
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.actionFailed)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (contact: ContactItem) => removeContact(contact.accountEmail, contact.href, contact.etag),
    onSuccess: () => {
      setSelectedHref(undefined)
      void queryClient.invalidateQueries({queryKey: ['contacts']})
      toast.success(t.dav.contacts.deletedToast)
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.actionFailed)
    },
  })

  const allContacts = contactsQuery.data?.contacts ?? EMPTY_CONTACTS
  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return allContacts
    return allContacts.filter(c => {
      const hay = [c.fullName, c.organization, c.title, c.notes, ...c.emails.map(e => e.value), ...c.phones.map(p => p.value)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [allContacts, searchQuery])

  const selectedContact = useMemo(() => (selectedHref ? allContacts.find(c => c.href === selectedHref) : undefined), [allContacts, selectedHref])

  if (davAccounts.length === 0) {
    return (
      <main className="bg-background flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="border-border bg-card text-primary flex size-12 items-center justify-center rounded-2xl border">
          <Users className="size-5" />
        </div>
        <h2 className="text-sm font-semibold">{t.dav.noDavConfiguredTitle}</h2>
        <p className="text-muted-foreground max-w-sm text-xs">{t.dav.noDavConfiguredDesc}</p>
      </main>
    )
  }

  const defaultWritableAccount =
    activeAccount !== 'all' && writableDavAccounts.some(a => a.email === activeAccount) ? activeAccount : (writableDavAccounts[0]?.email ?? '')

  const canEditSelected = selectedContact ? writableDavAccounts.some(a => a.email === selectedContact.accountEmail) : false
  const headerTitle =
    activeAccount === 'all' ? t.dav.contacts.unifiedTitle : (accounts.find(a => a.email === activeAccount)?.displayName ?? t.dav.contacts.title)

  return (
    <div className="flex h-full flex-1 overflow-hidden">
      {/* Left Directory Pane */}
      <section className="border-border bg-background/50 flex h-full w-[350px] shrink-0 flex-col border-r xl:w-[390px]">
        <div className="border-border bg-card/60 space-y-2.5 border-b px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold tracking-tight">{headerTitle}</h1>
              <p className="text-muted-foreground text-[11px]">{t.dav.contacts.countLabel(filteredContacts.length)}</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="icon-sm"
                title={t.dav.syncNow}
                aria-label={t.dav.syncNow}
                disabled={syncMutation.isPending || contactsQuery.isFetching}
                onClick={() => syncMutation.mutate()}>
                <RefreshCw className={cn('size-3.5', (syncMutation.isPending || contactsQuery.isFetching) && 'animate-spin text-primary')} />
              </Button>
              {writableDavAccounts.length > 0 && (
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingContact(undefined)
                    setEditorOpen(true)
                  }}
                  className="h-8 rounded-xl px-3 text-xs">
                  <Plus className="size-3.5" />
                  <span>{t.dav.contacts.newContact}</span>
                </Button>
              )}
            </div>
          </div>

          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={t.dav.contacts.searchPlaceholder}
              className="border-border/80 bg-background h-8 rounded-xl pr-7 pl-8 text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={t.list.clearSearch}
                onClick={() => setSearchQuery('')}
                className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5">
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {contactsQuery.isLoading ? (
            <div className="space-y-2.5 p-3.5">
              {[1, 2, 3, 4, 5].map(n => (
                <div key={n} className="bg-card/70 flex animate-pulse items-center gap-3 rounded-xl p-3">
                  <div className="bg-muted size-9 shrink-0 rounded-full" />
                  <div className="flex-1 space-y-1.5">
                    <div className="bg-muted h-3 w-2/5 rounded" />
                    <div className="bg-muted/70 h-2.5 w-3/5 rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredContacts.length === 0 ? (
            <div className="flex h-72 flex-col items-center justify-center gap-2 px-6 text-center">
              <div className="border-border bg-card text-primary flex size-11 items-center justify-center rounded-2xl border">
                <UserRound className="size-5" />
              </div>
              <p className="text-sm font-semibold">{searchQuery ? t.list.noMatchingTitle : t.dav.contacts.emptyTitle}</p>
              <p className="text-muted-foreground max-w-xs text-xs">{t.dav.contacts.emptyDesc}</p>
            </div>
          ) : (
            <div className="divide-border/50 divide-y">
              {filteredContacts.map(contact => {
                const isSelected = contact.href === selectedContact?.href
                const primaryEmail = contact.emails[0]?.value
                const avatarBg = avatarColorForEmail(primaryEmail || contact.fullName)
                const initials = initialsForAddress({name: contact.fullName, address: primaryEmail || contact.fullName})
                const subtitle = [contact.organization, primaryEmail || contact.phones[0]?.value].filter(Boolean).join(' · ')

                return (
                  <button
                    key={contact.href}
                    type="button"
                    onClick={() => setSelectedHref(contact.href)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition-colors',
                      isSelected ? 'bg-accent' : 'hover:bg-accent/45',
                    )}>
                    <span
                      style={{backgroundColor: avatarBg}}
                      className="flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white">
                      {initials}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-foreground truncate text-xs font-semibold">{contact.fullName}</span>
                        {activeAccount === 'all' && (
                          <span className="ml-auto size-2 shrink-0 rounded-full" style={{backgroundColor: contact.accountColor}} title={contact.accountEmail} />
                        )}
                      </div>
                      {subtitle && <div className="text-muted-foreground truncate text-[11px]">{subtitle}</div>}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {/* Right Contact Inspector Pane */}
      <main className="bg-background flex flex-1 flex-col overflow-y-auto p-6">
        {!selectedContact ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
            <div className="border-border bg-card text-primary flex size-12 items-center justify-center rounded-2xl border shadow-2xs">
              <Users className="size-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{t.dav.contacts.selectPromptTitle}</h3>
              <p className="text-muted-foreground max-w-sm text-xs">{t.dav.contacts.selectPromptDesc}</p>
            </div>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-2xl space-y-5">
            <div className="border-border bg-card flex flex-wrap items-start justify-between gap-4 rounded-2xl border p-6 shadow-2xs">
              <div className="flex items-center gap-4">
                <span
                  style={{backgroundColor: avatarColorForEmail(selectedContact.emails[0]?.value || selectedContact.fullName)}}
                  className="flex size-14 shrink-0 items-center justify-center rounded-2xl text-lg font-semibold text-white shadow-xs">
                  {initialsForAddress({name: selectedContact.fullName, address: selectedContact.emails[0]?.value || selectedContact.fullName})}
                </span>
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold tracking-tight">{selectedContact.fullName}</h2>
                  {(selectedContact.title || selectedContact.organization) && (
                    <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
                      <Building2 className="size-3.5" />
                      <span>{[selectedContact.title, selectedContact.organization].filter(Boolean).join(' · ')}</span>
                    </div>
                  )}
                  <Badge variant="outline" className="gap-1.5 text-[10px]">
                    <span className="size-2 rounded-full" style={{backgroundColor: selectedContact.accountColor}} />
                    <span>{selectedContact.accountEmail}</span>
                  </Badge>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {selectedContact.emails[0] && writableAccounts.length > 0 && (
                  <Button
                    size="sm"
                    onClick={() => {
                      const fromAcc = writableAccounts.find(a => a.email === selectedContact.accountEmail)?.email ?? writableAccounts[0]?.email
                      if (!fromAcc) return
                      openComposeWithDraft({
                        accountEmail: fromAcc,
                        to: selectedContact.emails[0]!.value,
                      })
                    }}>
                    <Mail className="size-3.5" />
                    <span>{t.dav.contacts.sendEmailAction}</span>
                  </Button>
                )}
                {canEditSelected && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setEditingContact(selectedContact)
                        setEditorOpen(true)
                      }}>
                      <Pencil className="size-3.5" />
                      <span>{t.dav.edit}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title={t.dav.delete}
                      aria-label={t.dav.delete}
                      disabled={deleteMutation.isPending}
                      onClick={() => deleteMutation.mutate(selectedContact)}
                      className="text-destructive hover:text-destructive">
                      <Trash2 className="size-4" />
                    </Button>
                  </>
                )}
              </div>
            </div>

            {selectedContact.emails.length > 0 && (
              <div className="border-border bg-card space-y-2 rounded-2xl border p-4">
                <div className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t.dav.contacts.emails}</div>
                <div className="divide-border/50 divide-y">
                  {selectedContact.emails.map((em, idx) => (
                    <div key={`${em.value}-${idx}`} className="flex items-center justify-between py-2 first:pt-0 last:pb-0">
                      <div className="flex items-center gap-2.5 text-xs">
                        <Mail className="text-primary size-3.5" />
                        <button
                          type="button"
                          onClick={() => {
                            const fromAcc = writableAccounts.find(a => a.email === selectedContact.accountEmail)?.email ?? writableAccounts[0]?.email
                            if (fromAcc) openComposeWithDraft({accountEmail: fromAcc, to: em.value})
                          }}
                          className="text-foreground hover:text-primary cursor-pointer font-medium hover:underline">
                          {em.value}
                        </button>
                        {em.type && <Badge variant="muted">{em.type}</Badge>}
                      </div>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => {
                          void navigator.clipboard?.writeText(em.value)
                          toast.success(t.dav.contacts.copyEmailToast)
                        }}>
                        <Copy className="size-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedContact.phones.length > 0 && (
              <div className="border-border bg-card space-y-2 rounded-2xl border p-4">
                <div className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t.dav.contacts.phones}</div>
                <div className="divide-border/50 divide-y">
                  {selectedContact.phones.map((ph, idx) => (
                    <div key={`${ph.value}-${idx}`} className="flex items-center justify-between py-2 text-xs first:pt-0 last:pb-0">
                      <a href={`tel:${ph.value}`} className="text-foreground hover:text-primary inline-flex items-center gap-2.5 font-medium hover:underline">
                        <Phone className="text-primary size-3.5" />
                        <span>{ph.value}</span>
                      </a>
                      {ph.type && <Badge variant="muted">{ph.type}</Badge>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedContact.notes && (
              <div className="border-border bg-card space-y-1.5 rounded-2xl border p-4">
                <div className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">{t.dav.contacts.notes}</div>
                <p className="text-foreground text-xs leading-relaxed whitespace-pre-wrap">{selectedContact.notes}</p>
              </div>
            )}
          </div>
        )}
      </main>

      <ContactEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        writableAccounts={writableDavAccounts}
        defaultAccountEmail={defaultWritableAccount}
        initialContact={editingContact}
        isSaving={saveMutation.isPending}
        onSave={async input => {
          await saveMutation.mutateAsync(input)
        }}
      />
    </div>
  )
}
