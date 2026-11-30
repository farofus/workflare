import {useState} from 'react'
import type * as React from 'react'

import {Trash2} from 'lucide-react'

import {Button} from '@/client/components/ui/Button'
import {Dialog, DialogContent, DialogHeader, DialogTitle} from '@/client/components/ui/Dialog'
import {Input, Textarea} from '@/client/components/ui/Input'
import {useI18n} from '@/client/i18n'
import type {AccessibleAccountSummary} from '@/shared/config'
import {parseSimpleRRule} from '@/shared/recurrence'
import type {CalendarEventItem, UpsertCalendarEventInput} from '@/shared/types'

interface CalendarEventDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  writableAccounts: AccessibleAccountSummary[]
  defaultAccountEmail: string
  initialDateMs?: number
  initialEvent?: CalendarEventItem
  isSaving: boolean
  isDeleting: boolean
  canEdit: boolean
  onSave: (input: UpsertCalendarEventInput) => Promise<void>
  onDelete: (event: CalendarEventItem) => Promise<void>
}

function toLocalDateInput(epochMs: number, useUtcDate: boolean): string {
  const d = new Date(epochMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  if (useUtcDate) {
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function toLocalDateTimeInput(epochMs: number): string {
  const d = new Date(epochMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function parseDateOnlyUtc(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(v => Number.parseInt(v, 10))
  return Date.UTC(y || 1970, (m || 1) - 1, d || 1, 0, 0, 0)
}

function CalendarEventForm({
  writableAccounts,
  defaultAccountEmail,
  initialDateMs,
  initialEvent,
  isSaving,
  isDeleting,
  canEdit,
  onClose,
  onSave,
  onDelete,
}: Omit<CalendarEventDialogProps, 'open' | 'onOpenChange'> & {onClose: () => void}) {
  const {t} = useI18n()

  const parsedFreq = parseSimpleRRule(initialEvent?.rrule)?.freq ?? 'NONE'

  const [accountEmail, setAccountEmail] = useState<string>(initialEvent?.accountEmail ?? defaultAccountEmail)
  const [summary, setSummary] = useState<string>(initialEvent?.summary ?? '')
  const [allDay, setAllDay] = useState<boolean>(initialEvent?.allDay ?? false)
  const [startDateStr, setStartDateStr] = useState<string>(() =>
    toLocalDateInput(initialEvent?.startsAt ?? initialDateMs ?? Date.now(), Boolean(initialEvent?.allDay)),
  )
  const [endDateStr, setEndDateStr] = useState<string>(() => {
    const start = initialEvent?.startsAt ?? initialDateMs ?? Date.now()
    return toLocalDateInput(initialEvent?.endsAt ?? start + 3_600_000, Boolean(initialEvent?.allDay))
  })
  const [startDtStr, setStartDtStr] = useState<string>(() => toLocalDateTimeInput(initialEvent?.startsAt ?? initialDateMs ?? Date.now()))
  const [endDtStr, setEndDtStr] = useState<string>(() => {
    const start = initialEvent?.startsAt ?? initialDateMs ?? Date.now()
    return toLocalDateTimeInput(initialEvent?.endsAt ?? start + 3_600_000)
  })
  const [repeatFreq, setRepeatFreq] = useState<'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'>(parsedFreq)
  const [location, setLocation] = useState<string>(initialEvent?.location ?? '')
  const [attendeesRaw, setAttendeesRaw] = useState<string>(() => (initialEvent?.attendees ?? []).join(', '))
  const [description, setDescription] = useState<string>(initialEvent?.description ?? '')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canEdit || !summary.trim() || !accountEmail) return

    let startsAt: number
    let endsAt: number
    if (allDay) {
      startsAt = parseDateOnlyUtc(startDateStr)
      endsAt = Math.max(startsAt, parseDateOnlyUtc(endDateStr)) + 86_399_999
    } else {
      startsAt = new Date(startDtStr).getTime()
      const parsedEnd = new Date(endDtStr).getTime()
      endsAt = Number.isFinite(parsedEnd) && parsedEnd >= startsAt ? parsedEnd : startsAt + 3_600_000
    }

    const attendees = attendeesRaw
      .split(/[,;\s]+/)
      .map(s => s.trim().toLowerCase())
      .filter(s => s.includes('@'))

    const rrule = repeatFreq === 'NONE' ? undefined : `FREQ=${repeatFreq}`

    await onSave({
      accountEmail,
      ...(initialEvent?.uid ? {uid: initialEvent.uid} : {}),
      ...(initialEvent?.href ? {href: initialEvent.href} : {}),
      ...(initialEvent?.etag ? {etag: initialEvent.etag} : {}),
      ...(initialEvent?.calendarUrl ? {calendarUrl: initialEvent.calendarUrl} : {}),
      summary: summary.trim(),
      startsAt,
      endsAt,
      allDay,
      ...(rrule ? {rrule} : {}),
      ...(location.trim() ? {location: location.trim()} : {}),
      ...(description.trim() ? {description: description.trim()} : {}),
      attendees,
    })
  }

  return (
    <form onSubmit={e => void handleSubmit(e)} className="space-y-3.5">
      <DialogHeader>
        <DialogTitle>{initialEvent ? t.dav.calendar.editEvent : t.dav.calendar.newEvent}</DialogTitle>
      </DialogHeader>

      {!initialEvent && writableAccounts.length > 1 && (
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
        <label className="text-muted-foreground text-xs font-medium">{t.dav.calendar.summary} *</label>
        <Input
          required
          autoFocus
          disabled={!canEdit}
          value={summary}
          onChange={e => setSummary(e.target.value)}
          placeholder={t.dav.calendar.summaryPlaceholder}
          className="h-9 text-xs"
        />
      </div>

      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
        <input type="checkbox" disabled={!canEdit} checked={allDay} onChange={e => setAllDay(e.target.checked)} className="accent-primary size-3.5 rounded" />
        <span>{t.dav.calendar.allDay}</span>
      </label>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.calendar.startsAt}</label>
          {allDay ? (
            <Input
              type="date"
              disabled={!canEdit}
              value={startDateStr}
              onChange={e => {
                setStartDateStr(e.target.value)
                if (e.target.value > endDateStr) setEndDateStr(e.target.value)
              }}
              className="h-9 text-xs"
            />
          ) : (
            <Input type="datetime-local" disabled={!canEdit} value={startDtStr} onChange={e => setStartDtStr(e.target.value)} className="h-9 text-xs" />
          )}
        </div>
        <div className="space-y-1">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.calendar.endsAt}</label>
          {allDay ? (
            <Input type="date" disabled={!canEdit} value={endDateStr} onChange={e => setEndDateStr(e.target.value)} className="h-9 text-xs" />
          ) : (
            <Input type="datetime-local" disabled={!canEdit} value={endDtStr} onChange={e => setEndDtStr(e.target.value)} className="h-9 text-xs" />
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="space-y-1">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.calendar.recurrence}</label>
          <select
            disabled={!canEdit}
            value={repeatFreq}
            onChange={e => setRepeatFreq(e.target.value as typeof repeatFreq)}
            className="border-border bg-background text-foreground h-9 w-full rounded-lg border px-2.5 text-xs">
            <option value="NONE">{t.dav.calendar.repeatNone}</option>
            <option value="DAILY">{t.dav.calendar.repeatDaily}</option>
            <option value="WEEKLY">{t.dav.calendar.repeatWeekly}</option>
            <option value="MONTHLY">{t.dav.calendar.repeatMonthly}</option>
            <option value="YEARLY">{t.dav.calendar.repeatYearly}</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-muted-foreground text-xs font-medium">{t.dav.calendar.location}</label>
          <Input
            disabled={!canEdit}
            value={location}
            onChange={e => setLocation(e.target.value)}
            placeholder={t.dav.calendar.locationPlaceholder}
            className="h-9 text-xs"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-muted-foreground text-xs font-medium">{t.dav.calendar.attendees}</label>
        <Input
          disabled={!canEdit}
          value={attendeesRaw}
          onChange={e => setAttendeesRaw(e.target.value)}
          placeholder={t.dav.calendar.attendeesPlaceholder}
          className="h-9 text-xs"
        />
      </div>

      <div className="space-y-1">
        <label className="text-muted-foreground text-xs font-medium">{t.dav.calendar.description}</label>
        <Textarea
          disabled={!canEdit}
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder={t.dav.calendar.descriptionPlaceholder}
          className="min-h-20 text-xs"
        />
      </div>

      <div className="border-border flex items-center justify-between border-t pt-3">
        <div>
          {initialEvent && canEdit && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDeleting || isSaving}
              onClick={() => void onDelete(initialEvent)}
              className="text-destructive hover:text-destructive">
              <Trash2 className="size-3.5" />
              <span>{t.dav.delete}</span>
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={isSaving || isDeleting}>
            {t.dav.cancel}
          </Button>
          {canEdit && (
            <Button type="submit" size="sm" disabled={isSaving || !summary.trim()}>
              {isSaving ? t.dav.saving : t.dav.save}
            </Button>
          )}
        </div>
      </div>
    </form>
  )
}

export function CalendarEventDialog({open, onOpenChange, ...rest}: CalendarEventDialogProps) {
  const formKey = `${rest.initialEvent?.href ?? 'new'}:${rest.initialDateMs ?? 0}:${rest.defaultAccountEmail}`
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">{open && <CalendarEventForm key={formKey} {...rest} onClose={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  )
}
