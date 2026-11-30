import type {CalendarSummary, UpsertCalendarEventInput} from '@/shared/dav-types'
import {err, ok, type Result} from '@/shared/result'
import {davRequest, discoverDavHomes, parseMultiStatusXml, resolveDavHref} from '@/worker/protocols/webdav'

export interface ParsedCalendarEventRecord {
  uid: string
  summary: string
  description?: string
  location?: string
  startsAt: number
  endsAt: number
  allDay: boolean
  rrule?: string
  attendees: string[]
  icsRaw: string
}

export interface SyncedCalendarEventRecord extends ParsedCalendarEventRecord {
  href: string
  etag?: string
  calendarUrl: string
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\[nN]/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim()
}

function escapeIcsText(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,')
}

export function parseIcsDateTime(rawVal: string, params: string[]): {epochMs: number; allDay: boolean} | undefined {
  const val = rawVal.trim()
  const isDateOnly = params.some(p => /VALUE=DATE$/i.test(p)) || /^\d{8}$/.test(val)

  if (isDateOnly && val.length >= 8) {
    const year = Number.parseInt(val.slice(0, 4), 10)
    const month = Number.parseInt(val.slice(4, 6), 10) - 1
    const day = Number.parseInt(val.slice(6, 8), 10)
    return {epochMs: Date.UTC(year, month, day, 0, 0, 0), allDay: true}
  }

  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(val)
  if (!dtMatch) {
    const fallback = Date.parse(val)
    return Number.isFinite(fallback) ? {epochMs: fallback, allDay: false} : undefined
  }

  const year = Number.parseInt(dtMatch[1] ?? '1970', 10)
  const month = Number.parseInt(dtMatch[2] ?? '1', 10) - 1
  const day = Number.parseInt(dtMatch[3] ?? '1', 10)
  const hour = Number.parseInt(dtMatch[4] ?? '0', 10)
  const minute = Number.parseInt(dtMatch[5] ?? '0', 10)
  const second = Number.parseInt(dtMatch[6] ?? '0', 10)

  const tzParam = params.find(p => /^TZID=/i.test(p))?.slice(5)
  if (dtMatch[7]?.toUpperCase() === 'Z' || !tzParam) {
    return {epochMs: Date.UTC(year, month, day, hour, minute, second), allDay: false}
  }

  // Convert zoned wall time to UTC using Intl.DateTimeFormat when TZID is valid
  try {
    const approxUtc = Date.UTC(year, month, day, hour, minute, second)
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tzParam,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    const parts = Object.fromEntries(dtf.formatToParts(new Date(approxUtc)).map(p => [p.type, p.value]))
    const zonedAsUtc = Date.UTC(
      Number.parseInt(parts.year ?? '1970', 10),
      Number.parseInt(parts.month ?? '1', 10) - 1,
      Number.parseInt(parts.day ?? '1', 10),
      Number.parseInt(parts.hour ?? '0', 10),
      Number.parseInt(parts.minute ?? '0', 10),
      Number.parseInt(parts.second ?? '0', 10),
    )
    const offsetMs = zonedAsUtc - approxUtc
    return {epochMs: approxUtc - offsetMs, allDay: false}
  } catch {
    return {epochMs: Date.UTC(year, month, day, hour, minute, second), allDay: false}
  }
}

function formatIcsUtcTimestamp(epochMs: number): string {
  const d = new Date(epochMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
}

function formatIcsDateOnly(epochMs: number): string {
  const d = new Date(epochMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`
}

export function parseICalendarEvents(raw: string): ParsedCalendarEventRecord[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '')
  const lines = normalized
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)

  const results: ParsedCalendarEventRecord[] = []
  let inVEvent = false
  let subComponentDepth = 0

  let uid = ''
  let summary = ''
  let description: string | undefined
  let location: string | undefined
  let startsAt: number | undefined
  let endsAt: number | undefined
  let allDay = false
  let rrule: string | undefined
  let attendees: string[] = []
  let hasRecurrenceId = false

  for (const line of lines) {
    if (/^BEGIN:VEVENT$/i.test(line)) {
      inVEvent = true
      subComponentDepth = 0
      uid = ''
      summary = ''
      description = undefined
      location = undefined
      startsAt = undefined
      endsAt = undefined
      allDay = false
      rrule = undefined
      attendees = []
      hasRecurrenceId = false
      continue
    }

    if (!inVEvent) continue

    if (/^BEGIN:/i.test(line)) {
      subComponentDepth += 1
      continue
    }
    if (/^END:VEVENT$/i.test(line) && subComponentDepth === 0) {
      inVEvent = false
      if (!hasRecurrenceId && startsAt !== undefined) {
        const defaultDuration = allDay ? 86_400_000 : 3_600_000
        const computedEnd = endsAt !== undefined && endsAt >= startsAt ? endsAt : startsAt + defaultDuration
        results.push({
          uid: uid || crypto.randomUUID(),
          summary: summary || '(Untitled event)',
          ...(description ? {description} : {}),
          ...(location ? {location} : {}),
          startsAt,
          endsAt: computedEnd,
          allDay,
          ...(rrule ? {rrule} : {}),
          attendees,
          icsRaw: raw,
        })
      }
      continue
    }
    if (/^END:/i.test(line)) {
      subComponentDepth = Math.max(0, subComponentDepth - 1)
      continue
    }
    if (subComponentDepth > 0) continue

    const colonIdx = line.indexOf(':')
    if (colonIdx <= 0) continue

    const leftParts = line.slice(0, colonIdx).split(';')
    const prop = (leftParts[0] ?? '').toUpperCase()
    const params = leftParts.slice(1)
    const val = line.slice(colonIdx + 1)

    if (prop === 'UID') {
      uid = unescapeIcsText(val)
    } else if (prop === 'RECURRENCE-ID') {
      hasRecurrenceId = true
    } else if (prop === 'SUMMARY') {
      summary = unescapeIcsText(val)
    } else if (prop === 'DESCRIPTION') {
      const desc = unescapeIcsText(val)
      if (desc) description = desc
    } else if (prop === 'LOCATION') {
      const loc = unescapeIcsText(val)
      if (loc) location = loc
    } else if (prop === 'DTSTART') {
      const parsed = parseIcsDateTime(val, params)
      if (parsed) {
        startsAt = parsed.epochMs
        allDay = parsed.allDay
      }
    } else if (prop === 'DTEND') {
      const parsed = parseIcsDateTime(val, params)
      if (parsed) {
        // Exclusive DTEND for VALUE=DATE in RFC 5545: subtract 1ms if > startsAt so single-day event stays on same UTC date
        endsAt = parsed.allDay && startsAt !== undefined && parsed.epochMs > startsAt ? parsed.epochMs - 1 : parsed.epochMs
      }
    } else if (prop === 'RRULE') {
      rrule = val.trim()
    } else if (prop === 'ATTENDEE') {
      const email = val
        .replace(/^mailto:/i, '')
        .trim()
        .toLowerCase()
      if (email.includes('@') && !attendees.includes(email)) {
        attendees.push(email)
      }
    }
  }

  return results
}

export function serializeICalendarEvent(input: UpsertCalendarEventInput & {uid: string}): string {
  const dtstamp = formatIcsUtcTimestamp(Date.now())
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Workflare//CalDAV 0.1//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(input.uid)}`,
    `DTSTAMP:${dtstamp}`,
  ]

  if (input.allDay) {
    const startDate = formatIcsDateOnly(input.startsAt)
    // RFC 5545 exclusive DTEND for all-day events: next calendar day
    const inclusiveEndDayStart = Date.UTC(new Date(input.endsAt).getUTCFullYear(), new Date(input.endsAt).getUTCMonth(), new Date(input.endsAt).getUTCDate())
    const exclusiveEnd = Math.max(
      inclusiveEndDayStart + 86_400_000,
      Date.UTC(new Date(input.startsAt).getUTCFullYear(), new Date(input.startsAt).getUTCMonth(), new Date(input.startsAt).getUTCDate()) + 86_400_000,
    )
    lines.push(`DTSTART;VALUE=DATE:${startDate}`, `DTEND;VALUE=DATE:${formatIcsDateOnly(exclusiveEnd)}`)
  } else {
    const safeEnd = Math.max(input.endsAt, input.startsAt + 900_000)
    lines.push(`DTSTART:${formatIcsUtcTimestamp(input.startsAt)}`, `DTEND:${formatIcsUtcTimestamp(safeEnd)}`)
  }

  lines.push(`SUMMARY:${escapeIcsText(input.summary.trim())}`)
  if (input.description?.trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(input.description.trim())}`)
  }
  if (input.location?.trim()) {
    lines.push(`LOCATION:${escapeIcsText(input.location.trim())}`)
  }
  if (input.rrule?.trim()) {
    lines.push(`RRULE:${input.rrule.trim().replace(/^RRULE:/i, '')}`)
  }
  for (const att of input.attendees) {
    lines.push(`ATTENDEE;CN=${att};RSVP=TRUE:mailto:${att}`)
  }
  lines.push('END:VEVENT', 'END:VCALENDAR')

  return `${lines.join('\r\n')}\r\n`
}

export async function syncCalDavAccount(
  davBaseUrl: string,
  username: string,
  password: string,
): Promise<Result<{calendars: CalendarSummary[]; events: SyncedCalendarEventRecord[]}>> {
  const homesRes = await discoverDavHomes(davBaseUrl, username, password)
  if (!homesRes.ok) {
    return homesRes
  }

  const homeUrl = homesRes.data.calendarHomeUrl ?? resolveDavHref(davBaseUrl, `/calendars/${encodeURIComponent(username)}/`)

  const listBody = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/" xmlns:ical="http://apple.com/ns/ical/">
  <d:prop>
    <d:displayname/>
    <d:resourcetype/>
    <cs:getctag/>
    <d:sync-token/>
    <ical:calendar-color/>
  </d:prop>
</d:propfind>`

  const calsRes = await davRequest(homeUrl, {
    method: 'PROPFIND',
    username,
    password,
    depth: '1',
    contentType: 'application/xml; charset=utf-8',
    body: listBody,
  })

  if (!calsRes.ok) {
    return calsRes
  }

  const now = Date.now()
  const calItems = parseMultiStatusXml(calsRes.data.body).filter(item => item.isCalendar)
  const calendars: CalendarSummary[] = calItems.map(item => ({
    url: resolveDavHref(calsRes.data.finalUrl, item.href),
    displayName: item.displayName || 'Calendar',
    ...(item.calendarColor ? {color: item.calendarColor} : {}),
    ...(item.ctag ? {ctag: item.ctag} : {}),
    updatedAt: now,
  }))

  const reportBody = `<?xml version="1.0" encoding="utf-8"?>
<cal:calendar-query xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    <cal:calendar-data/>
  </d:prop>
  <cal:filter>
    <cal:comp-filter name="VCALENDAR">
      <cal:comp-filter name="VEVENT"/>
    </cal:comp-filter>
  </cal:filter>
</cal:calendar-query>`

  const events: SyncedCalendarEventRecord[] = []
  for (const cal of calendars) {
    const rep = await davRequest(cal.url, {
      method: 'REPORT',
      username,
      password,
      depth: '1',
      contentType: 'application/xml; charset=utf-8',
      body: reportBody,
    })
    if (!rep.ok || rep.data.status >= 400) continue

    for (const item of parseMultiStatusXml(rep.data.body)) {
      if (!item.calendarData) continue
      const parsedList = parseICalendarEvents(item.calendarData)
      const primary = parsedList[0]
      if (!primary) continue
      events.push({
        ...primary,
        href: resolveDavHref(cal.url, item.href),
        ...(item.etag ? {etag: item.etag} : {}),
        calendarUrl: cal.url,
      })
    }
  }

  return ok({calendars, events})
}

export async function putCalDavEvent(opts: {
  davBaseUrl: string
  username: string
  password: string
  calendarUrl: string
  input: UpsertCalendarEventInput
}): Promise<Result<SyncedCalendarEventRecord>> {
  const uid = opts.input.uid?.trim() || crypto.randomUUID()
  const icsRaw = serializeICalendarEvent({...opts.input, uid})
  const baseCal = opts.calendarUrl.endsWith('/') ? opts.calendarUrl : `${opts.calendarUrl}/`
  const targetUrl = opts.input.href ? resolveDavHref(opts.davBaseUrl, opts.input.href) : `${baseCal}${encodeURIComponent(uid)}.ics`

  const putRes = await davRequest(targetUrl, {
    method: 'PUT',
    username: opts.username,
    password: opts.password,
    contentType: 'text/calendar; charset=utf-8',
    body: icsRaw,
    ...(opts.input.href && opts.input.etag ? {ifMatch: opts.input.etag} : {}),
  })

  if (!putRes.ok) {
    return putRes
  }
  if (putRes.data.status >= 400) {
    return err('DAV_ERROR', `CalDAV PUT failed (${putRes.data.status})`, {url: targetUrl})
  }

  const parsed = parseICalendarEvents(icsRaw)[0]
  if (!parsed) {
    return err('VALIDATION_ERROR', 'Failed to parse generated iCalendar event')
  }

  const nextEtag = putRes.data.headers.get('etag')?.trim() || opts.input.etag
  return ok({
    ...parsed,
    href: putRes.data.finalUrl,
    ...(nextEtag ? {etag: nextEtag} : {}),
    calendarUrl: opts.calendarUrl,
  })
}

export async function deleteCalDavEvent(opts: {
  davBaseUrl: string
  username: string
  password: string
  href: string
  etag?: string
}): Promise<Result<{deleted: true}>> {
  const targetUrl = resolveDavHref(opts.davBaseUrl, opts.href)
  const delRes = await davRequest(targetUrl, {
    method: 'DELETE',
    username: opts.username,
    password: opts.password,
    ...(opts.etag ? {ifMatch: opts.etag} : {}),
  })

  if (!delRes.ok) {
    return delRes
  }
  if (delRes.data.status >= 400 && delRes.data.status !== 404) {
    return err('DAV_ERROR', `CalDAV DELETE failed (${delRes.data.status})`, {url: targetUrl})
  }
  return ok({deleted: true})
}
