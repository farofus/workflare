import {addDays, addMonths, addWeeks, addYears} from 'date-fns'

import type {CalendarEventItem, RecurrenceFreq} from '@/shared/dav-types'

export interface CalendarOccurrence {
  occurrenceKey: string
  occurrenceStartsAt: number
  occurrenceEndsAt: number
  isRecurringInstance: boolean
  event: CalendarEventItem
}

interface ParsedRRule {
  freq: RecurrenceFreq
  interval: number
  count?: number
  untilMs?: number
}

export function parseSimpleRRule(rruleRaw?: string): ParsedRRule | undefined {
  if (!rruleRaw) return undefined
  const clean = rruleRaw.replace(/^RRULE:/i, '').trim()
  const kv = new Map<string, string>()
  for (const part of clean.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0) {
      kv.set(part.slice(0, eq).toUpperCase(), part.slice(eq + 1).toUpperCase())
    }
  }

  const freq = kv.get('FREQ')
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') {
    return undefined
  }

  const intervalRaw = Number.parseInt(kv.get('INTERVAL') ?? '1', 10)
  const interval = Number.isFinite(intervalRaw) && intervalRaw > 0 ? intervalRaw : 1

  const countRaw = kv.get('COUNT') ? Number.parseInt(kv.get('COUNT')!, 10) : undefined
  const count = countRaw && Number.isFinite(countRaw) && countRaw > 0 ? countRaw : undefined

  let untilMs: number | undefined
  const untilStr = kv.get('UNTIL')
  if (untilStr) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(untilStr)
    if (m) {
      untilMs = Date.UTC(
        Number.parseInt(m[1]!, 10),
        Number.parseInt(m[2]!, 10) - 1,
        Number.parseInt(m[3]!, 10),
        m[4] ? Number.parseInt(m[4], 10) : 23,
        m[5] ? Number.parseInt(m[5], 10) : 59,
        m[6] ? Number.parseInt(m[6], 10) : 59,
      )
    }
  }

  return {
    freq,
    interval,
    ...(count ? {count} : {}),
    ...(untilMs ? {untilMs} : {}),
  }
}

function advanceDate(base: Date, freq: RecurrenceFreq, steps: number): Date {
  switch (freq) {
    case 'DAILY':
      return addDays(base, steps)
    case 'WEEKLY':
      return addWeeks(base, steps)
    case 'MONTHLY':
      return addMonths(base, steps)
    case 'YEARLY':
      return addYears(base, steps)
  }
}

export function expandCalendarOccurrences(events: CalendarEventItem[], rangeStartMs: number, rangeEndMs: number): CalendarOccurrence[] {
  const occurrences: CalendarOccurrence[] = []

  for (const event of events) {
    const duration = Math.max(0, event.endsAt - event.startsAt)
    const parsedRule = parseSimpleRRule(event.rrule)

    if (!parsedRule) {
      if (event.endsAt >= rangeStartMs && event.startsAt <= rangeEndMs) {
        occurrences.push({
          occurrenceKey: `${event.accountEmail}::${event.href}::${event.startsAt}`,
          occurrenceStartsAt: event.startsAt,
          occurrenceEndsAt: event.endsAt,
          isRecurringInstance: false,
          event,
        })
      }
      continue
    }

    const baseDate = new Date(event.startsAt)
    const maxInstances = Math.min(parsedRule.count ?? 400, 400)

    for (let idx = 0; idx < maxInstances; idx += 1) {
      const occStart = idx === 0 ? event.startsAt : advanceDate(baseDate, parsedRule.freq, idx * parsedRule.interval).getTime()
      if (occStart > rangeEndMs) break
      if (parsedRule.untilMs !== undefined && occStart > parsedRule.untilMs) break

      const occEnd = occStart + duration
      if (occEnd >= rangeStartMs) {
        occurrences.push({
          occurrenceKey: `${event.accountEmail}::${event.href}::${occStart}`,
          occurrenceStartsAt: occStart,
          occurrenceEndsAt: occEnd,
          isRecurringInstance: true,
          event,
        })
      }
    }
  }

  return occurrences.sort((a, b) => a.occurrenceStartsAt - b.occurrenceStartsAt || a.event.summary.localeCompare(b.event.summary))
}
