import {useMemo, useState} from 'react'

import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query'
import {addDays, addMonths, endOfMonth, endOfWeek, format, isSameMonth, isToday, startOfDay, startOfMonth, startOfWeek, subMonths} from 'date-fns'
import {Calendar, CalendarDays, ChevronLeft, ChevronRight, Clock, List, MapPin, Plus, RefreshCw, Repeat} from 'lucide-react'
import {toast} from 'sonner'

import {CalendarEventDialog} from '@/client/components/calendar/CalendarEventDialog'
import {Badge} from '@/client/components/ui/Badge'
import {Button} from '@/client/components/ui/Button'
import {useWorkspace} from '@/client/context/WorkspaceContext'
import {formatCalendarDayHeading, formatCalendarMonthHeading, getLocalizedWeekdays, useI18n} from '@/client/i18n'
import {fetchCalendarEvents, removeCalendarEvent, saveCalendarEvent} from '@/client/lib/api'
import {cn} from '@/client/lib/cn'
import {expandCalendarOccurrences, type CalendarOccurrence} from '@/shared/recurrence'
import type {CalendarEventItem, UpsertCalendarEventInput} from '@/shared/types'

const EMPTY_EVENTS: CalendarEventItem[] = []

interface CalendarWorkspaceProps {
  activeAccount: string
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function occurrenceDayKey(occ: CalendarOccurrence): string {
  const d = new Date(occ.occurrenceStartsAt)
  if (occ.event.allDay) {
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  }
  return localDayKey(d)
}

export function CalendarWorkspace({activeAccount}: CalendarWorkspaceProps) {
  const queryClient = useQueryClient()
  const {locale, t} = useI18n()
  const {accounts, writableAccounts} = useWorkspace()

  const [cursorDate, setCursorDate] = useState<Date>(() => new Date())
  const [viewMode, setViewMode] = useState<'month' | 'agenda'>('month')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingEvent, setEditingEvent] = useState<CalendarEventItem | undefined>(undefined)
  const [seedDateMs, setSeedDateMs] = useState<number | undefined>(undefined)

  const davAccounts = useMemo(() => accounts.filter(a => a.hasDav), [accounts])
  const writableDavAccounts = useMemo(() => writableAccounts.filter(a => a.hasDav), [writableAccounts])

  const eventsQuery = useQuery({
    queryKey: ['calendar-events', activeAccount],
    queryFn: () => fetchCalendarEvents({account: activeAccount}),
    enabled: davAccounts.length > 0,
  })

  const syncMutation = useMutation({
    mutationFn: () => fetchCalendarEvents({account: activeAccount, sync: true}),
    onSuccess: data => {
      queryClient.setQueryData(['calendar-events', activeAccount], data)
      toast.success(t.dav.syncedToast)
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.syncFailed)
    },
  })

  const saveMutation = useMutation({
    mutationFn: (input: UpsertCalendarEventInput) => saveCalendarEvent(input),
    onSuccess: () => {
      setDialogOpen(false)
      void queryClient.invalidateQueries({queryKey: ['calendar-events']})
      toast.success(t.dav.calendar.savedToast)
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.actionFailed)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (ev: CalendarEventItem) => removeCalendarEvent(ev.accountEmail, ev.href, ev.etag),
    onSuccess: () => {
      setDialogOpen(false)
      void queryClient.invalidateQueries({queryKey: ['calendar-events']})
      toast.success(t.dav.calendar.deletedToast)
    },
    onError: cause => {
      toast.error(cause instanceof Error ? cause.message : t.toasts.actionFailed)
    },
  })

  const gridStart = useMemo(() => startOfWeek(startOfMonth(cursorDate), {weekStartsOn: 0}), [cursorDate])
  const gridEnd = useMemo(() => endOfWeek(endOfMonth(cursorDate), {weekStartsOn: 0}), [cursorDate])

  const gridDays = useMemo(() => {
    const days: Date[] = []
    let cur = gridStart
    while (cur <= gridEnd && days.length < 42) {
      days.push(cur)
      cur = addDays(cur, 1)
    }
    return days
  }, [gridEnd, gridStart])

  const rawEvents = eventsQuery.data?.events ?? EMPTY_EVENTS
  const occurrences = useMemo(() => {
    const rangeStart = viewMode === 'month' ? gridStart.getTime() - 86_400_000 : startOfDay(cursorDate).getTime()
    const rangeEnd = viewMode === 'month' ? gridEnd.getTime() + 86_400_000 : addDays(endOfMonth(cursorDate), 31).getTime()
    return expandCalendarOccurrences(rawEvents, rangeStart, rangeEnd)
  }, [cursorDate, gridEnd, gridStart, rawEvents, viewMode])

  const occurrencesByDay = useMemo(() => {
    const map = new Map<string, CalendarOccurrence[]>()
    for (const occ of occurrences) {
      const key = occurrenceDayKey(occ)
      const list = map.get(key)
      if (list) list.push(occ)
      else map.set(key, [occ])
    }
    return map
  }, [occurrences])

  const weekdays = useMemo(() => getLocalizedWeekdays(locale), [locale])

  if (davAccounts.length === 0) {
    return (
      <main className="bg-background flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="border-border bg-card text-primary flex size-12 items-center justify-center rounded-2xl border">
          <Calendar className="size-5" />
        </div>
        <h2 className="text-sm font-semibold">{t.dav.noDavConfiguredTitle}</h2>
        <p className="text-muted-foreground max-w-sm text-xs">{t.dav.noDavConfiguredDesc}</p>
      </main>
    )
  }

  const defaultWritableAccount =
    activeAccount !== 'all' && writableDavAccounts.some(a => a.email === activeAccount) ? activeAccount : (writableDavAccounts[0]?.email ?? '')

  const canCreate = writableDavAccounts.length > 0
  const canEditModal = editingEvent ? writableDavAccounts.some(a => a.email === editingEvent.accountEmail) : canCreate

  const openNewAtDate = (day: Date) => {
    if (!canCreate) return
    const seeded = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0, 0).getTime()
    setEditingEvent(undefined)
    setSeedDateMs(seeded)
    setDialogOpen(true)
  }

  const agendaGroups = Array.from(occurrencesByDay.entries()).sort(([a], [b]) => a.localeCompare(b))

  return (
    <main className="bg-background flex h-full flex-1 flex-col overflow-hidden">
      {/* Calendar Top Header */}
      <header className="border-border bg-card/60 flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => setCursorDate(new Date())} className="h-8 rounded-lg px-2.5 text-xs">
              {t.dav.calendar.today}
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => setCursorDate(d => subMonths(d, 1))}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => setCursorDate(d => addMonths(d, 1))}>
              <ChevronRight className="size-4" />
            </Button>
          </div>

          <h1 className="text-base font-semibold tracking-tight">{formatCalendarMonthHeading(cursorDate, locale)}</h1>

          {activeAccount !== 'all' && (
            <Badge variant="outline" className="gap-1.5 text-[10px]">
              <span className="size-2 rounded-full" style={{backgroundColor: accounts.find(a => a.email === activeAccount)?.color}} />
              <span>{activeAccount}</span>
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="border-border bg-background flex items-center rounded-lg border p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                viewMode === 'month' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}>
              <CalendarDays className="size-3.5" />
              <span>{t.dav.calendar.monthView}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('agenda')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                viewMode === 'agenda' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}>
              <List className="size-3.5" />
              <span>{t.dav.calendar.agendaView}</span>
            </button>
          </div>

          <Button
            variant="ghost"
            size="icon-sm"
            title={t.dav.syncNow}
            aria-label={t.dav.syncNow}
            disabled={syncMutation.isPending || eventsQuery.isFetching}
            onClick={() => syncMutation.mutate()}>
            <RefreshCw className={cn('size-3.5', (syncMutation.isPending || eventsQuery.isFetching) && 'animate-spin text-primary')} />
          </Button>

          {canCreate && (
            <Button
              size="sm"
              onClick={() => {
                setEditingEvent(undefined)
                setSeedDateMs(new Date(cursorDate.getFullYear(), cursorDate.getMonth(), new Date().getDate(), 9, 0, 0).getTime())
                setDialogOpen(true)
              }}
              className="h-8 rounded-xl px-3 text-xs">
              <Plus className="size-3.5" />
              <span>{t.dav.calendar.newEvent}</span>
            </Button>
          )}
        </div>
      </header>

      {/* Month View vs Agenda View */}
      {viewMode === 'month' ? (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="border-border bg-card/40 grid grid-cols-7 border-b">
            {weekdays.map((dayLabel, i) => (
              <div key={i} className="text-muted-foreground py-2 text-center text-[11px] font-semibold tracking-wider uppercase">
                {dayLabel}
              </div>
            ))}
          </div>

          <div className="divide-border/60 grid flex-1 auto-rows-fr grid-cols-7 divide-x divide-y overflow-y-auto">
            {gridDays.map(day => {
              const key = localDayKey(day)
              const dayItems = occurrencesByDay.get(key) ?? []
              const inMonth = isSameMonth(day, cursorDate)
              const today = isToday(day)

              return (
                <div
                  key={key}
                  onClick={() => openNewAtDate(day)}
                  className={cn(
                    'flex min-h-24 flex-col gap-1 p-1.5 transition-colors',
                    canCreate && 'cursor-pointer hover:bg-accent/25',
                    !inMonth && 'bg-secondary/25 text-muted-foreground/60',
                  )}>
                  <div className="flex items-center justify-between px-1">
                    <span
                      className={cn(
                        'inline-flex size-6 items-center justify-center rounded-full text-xs font-medium',
                        today && 'bg-primary font-semibold text-primary-foreground',
                      )}>
                      {day.getDate()}
                    </span>
                  </div>

                  <div className="space-y-1 overflow-hidden">
                    {dayItems.slice(0, 3).map(occ => (
                      <button
                        key={occ.occurrenceKey}
                        type="button"
                        onClick={ev => {
                          ev.stopPropagation()
                          setEditingEvent(occ.event)
                          setDialogOpen(true)
                        }}
                        style={{borderLeftColor: occ.event.accountColor}}
                        className="bg-card hover:bg-accent flex w-full cursor-pointer items-center gap-1.5 truncate rounded-md border border-l-3 px-1.5 py-0.5 text-left text-[11px] shadow-2xs transition-colors">
                        {!occ.event.allDay && (
                          <span className="text-muted-foreground shrink-0 font-mono text-[10px]">{format(new Date(occ.occurrenceStartsAt), 'HH:mm')}</span>
                        )}
                        <span className="text-foreground truncate font-medium">{occ.event.summary}</span>
                      </button>
                    ))}
                    {dayItems.length > 3 && (
                      <div className="text-muted-foreground px-1.5 text-[10px] font-medium">{t.dav.calendar.moreEvents(dayItems.length - 3)}</div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-6">
          {agendaGroups.length === 0 ? (
            <div className="flex h-72 flex-col items-center justify-center gap-2 text-center">
              <div className="border-border bg-card text-primary flex size-12 items-center justify-center rounded-2xl border">
                <CalendarDays className="size-5" />
              </div>
              <p className="text-sm font-semibold">{t.dav.calendar.emptyAgendaTitle}</p>
              <p className="text-muted-foreground max-w-xs text-xs">{t.dav.calendar.emptyAgendaDesc}</p>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {agendaGroups.map(([dayKey, items]) => {
                const [y, m, d] = dayKey.split('-').map(v => Number.parseInt(v, 10))
                const dayDate = new Date(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0)
                return (
                  <section key={dayKey} className="space-y-2">
                    <h2 className="text-muted-foreground px-1 text-xs font-semibold tracking-wide uppercase">{formatCalendarDayHeading(dayDate, locale)}</h2>
                    <div className="space-y-2">
                      {items.map(occ => (
                        <button
                          key={occ.occurrenceKey}
                          type="button"
                          onClick={() => {
                            setEditingEvent(occ.event)
                            setDialogOpen(true)
                          }}
                          style={{borderLeftColor: occ.event.accountColor}}
                          className="border-border bg-card hover:bg-accent/50 flex w-full cursor-pointer items-start justify-between gap-4 rounded-xl border border-l-4 p-3.5 text-left shadow-2xs transition-colors">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="text-foreground text-sm font-semibold">{occ.event.summary}</span>
                              {occ.event.rrule && <Repeat className="text-muted-foreground size-3.5" />}
                            </div>
                            <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="size-3" />
                                {occ.event.allDay
                                  ? t.dav.calendar.allDay
                                  : `${format(new Date(occ.occurrenceStartsAt), 'HH:mm')} – ${format(new Date(occ.occurrenceEndsAt), 'HH:mm')}`}
                              </span>
                              {occ.event.location && (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="size-3" />
                                  <span>{occ.event.location}</span>
                                </span>
                              )}
                            </div>
                          </div>
                          <Badge variant="outline" className="shrink-0 gap-1.5 text-[10px]">
                            <span className="size-2 rounded-full" style={{backgroundColor: occ.event.accountColor}} />
                            <span>{occ.event.accountEmail}</span>
                          </Badge>
                        </button>
                      ))}
                    </div>
                  </section>
                )
              })}
            </div>
          )}
        </div>
      )}

      <CalendarEventDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        writableAccounts={writableDavAccounts}
        defaultAccountEmail={defaultWritableAccount}
        initialDateMs={seedDateMs}
        initialEvent={editingEvent}
        isSaving={saveMutation.isPending}
        isDeleting={deleteMutation.isPending}
        canEdit={canEditModal}
        onSave={async input => {
          await saveMutation.mutateAsync(input)
        }}
        onDelete={async ev => {
          await deleteMutation.mutateAsync(ev)
        }}
      />
    </main>
  )
}
