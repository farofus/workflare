import {useState} from 'react'
import type * as React from 'react'

import {Plus, Trash2} from 'lucide-react'

import {Button} from '@/client/components/ui/Button'
import {Dialog, DialogContent, DialogHeader, DialogTitle} from '@/client/components/ui/Dialog'
import {Input, Textarea} from '@/client/components/ui/Input'
import {useI18n} from '@/client/i18n'
import type {AccessibleAccountSummary} from '@/shared/config'
import type {ContactItem, UpsertContactInput} from '@/shared/types'

interface ContactEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  writableAccounts: AccessibleAccountSummary[]
  defaultAccountEmail: string
  initialContact?: ContactItem
  isSaving: boolean
  onSave: (input: UpsertContactInput) => Promise<void>
}

function ContactEditorForm({
  writableAccounts,
  defaultAccountEmail,
  initialContact,
  isSaving,
  onClose,
  onSave,
}: Omit<ContactEditorDialogProps, 'open' | 'onOpenChange'> & {onClose: () => void}) {
  const {t} = useI18n()

  const [accountEmail, setAccountEmail] = useState<string>(initialContact?.accountEmail ?? defaultAccountEmail)
  const [fullName, setFullName] = useState<string>(initialContact?.fullName ?? '')
  const [organization, setOrganization] = useState<string>(initialContact?.organization ?? '')
  const [title, setTitle] = useState<string>(initialContact?.title ?? '')
  const [emails, setEmails] = useState<string[]>(() => (initialContact && initialContact.emails.length > 0 ? initialContact.emails.map(e => e.value) : ['']))
  const [phones, setPhones] = useState<string[]>(() => (initialContact && initialContact.phones.length > 0 ? initialContact.phones.map(p => p.value) : ['']))
  const [notes, setNotes] = useState<string>(initialContact?.notes ?? '')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!fullName.trim() || !accountEmail) return

    const cleanEmails = emails
      .map(v => v.trim())
      .filter(Boolean)
      .map(value => ({value}))
    const cleanPhones = phones
      .map(v => v.trim())
      .filter(Boolean)
      .map(value => ({value}))

    await onSave({
      accountEmail,
      ...(initialContact?.uid ? {uid: initialContact.uid} : {}),
      ...(initialContact?.href ? {href: initialContact.href} : {}),
      ...(initialContact?.etag ? {etag: initialContact.etag} : {}),
      ...(initialContact?.addressBookUrl ? {addressBookUrl: initialContact.addressBookUrl} : {}),
      fullName: fullName.trim(),
      emails: cleanEmails,
      phones: cleanPhones,
      ...(organization.trim() ? {organization: organization.trim()} : {}),
      ...(title.trim() ? {title: title.trim()} : {}),
      ...(notes.trim() ? {notes: notes.trim()} : {}),
    })
  }

  return (
    <form onSubmit={e => void handleSubmit(e)} className="space-y-3.5">
      <DialogHeader>
        <DialogTitle>{initialContact ? t.dav.contacts.editContact : t.dav.contacts.newContact}</DialogTitle>
      </DialogHeader>

      {!initialContact && writableAccounts.length > 1 && (
        <div className="space-y-1">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.accountField}</label>
          <select
            value={accountEmail}
            onChange={e => setAccountEmail(e.target.value)}
            className="border-border bg-background text-foreground h-9 w-full rounded-lg border px-2.5 text-xs">
            {writableAccounts.map(acc => (
              <option key={acc.email} value={acc.email}>
                {acc.displayName} ({acc.email})
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="space-y-1">
        <label className="text-muted-foreground text-xs font-medium">{t.dav.contacts.fullName} *</label>
        <Input
          required
          autoFocus
          value={fullName}
          onChange={e => setFullName(e.target.value)}
          placeholder={t.dav.contacts.fullNamePlaceholder}
          className="h-9 text-xs"
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.contacts.organization}</label>
          <Input
            value={organization}
            onChange={e => setOrganization(e.target.value)}
            placeholder={t.dav.contacts.organizationPlaceholder}
            className="h-9 text-xs"
          />
        </div>
        <div className="space-y-1">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.contacts.jobTitle}</label>
          <Input value={title} onChange={e => setTitle(e.target.value)} placeholder={t.dav.contacts.jobTitlePlaceholder} className="h-9 text-xs" />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.contacts.emails}</label>
          <button
            type="button"
            onClick={() => setEmails(prev => [...prev, ''])}
            className="text-primary inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium hover:underline">
            <Plus className="size-3" />
            <span>{t.dav.contacts.addEmail}</span>
          </button>
        </div>
        {emails.map((emailVal, idx) => (
          <div key={idx} className="flex items-center gap-1.5">
            <Input
              type="email"
              value={emailVal}
              onChange={e => setEmails(prev => prev.map((v, i) => (i === idx ? e.target.value : v)))}
              placeholder={t.dav.contacts.emailPlaceholder}
              className="h-8 text-xs"
            />
            {emails.length > 1 && (
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => setEmails(prev => prev.filter((_, i) => i !== idx))}>
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </div>
        ))}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.contacts.phones}</label>
          <button
            type="button"
            onClick={() => setPhones(prev => [...prev, ''])}
            className="text-primary inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium hover:underline">
            <Plus className="size-3" />
            <span>{t.dav.contacts.addPhone}</span>
          </button>
        </div>
        {phones.map((phoneVal, idx) => (
          <div key={idx} className="flex items-center gap-1.5">
            <Input
              type="tel"
              value={phoneVal}
              onChange={e => setPhones(prev => prev.map((v, i) => (i === idx ? e.target.value : v)))}
              placeholder={t.dav.contacts.phonePlaceholder}
              className="h-8 text-xs"
            />
            {phones.length > 1 && (
              <Button type="button" variant="ghost" size="icon-sm" onClick={() => setPhones(prev => prev.filter((_, i) => i !== idx))}>
                <Trash2 className="size-3.5" />
              </Button>
            )}
          </div>
        ))}
      </div>

      <div className="space-y-1">
        <label className="text-muted-foreground text-xs font-medium">{t.dav.contacts.notes}</label>
        <Textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder={t.dav.contacts.notesPlaceholder} className="min-h-20 text-xs" />
      </div>

      <div className="border-border flex items-center justify-end gap-2 border-t pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={isSaving}>
          {t.dav.cancel}
        </Button>
        <Button type="submit" size="sm" disabled={isSaving || !fullName.trim()}>
          {isSaving ? t.dav.saving : t.dav.save}
        </Button>
      </div>
    </form>
  )
}

export function ContactEditorDialog({open, onOpenChange, ...rest}: ContactEditorDialogProps) {
  const formKey = `${rest.initialContact?.href ?? 'new'}:${rest.defaultAccountEmail}`
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">{open && <ContactEditorForm key={formKey} {...rest} onClose={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  )
}
