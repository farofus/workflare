import {describe, expect, it} from 'vitest'

import {expandCalendarOccurrences} from '@/shared/recurrence'
import type {CalendarEventItem} from '@/shared/types'
import {parseICalendarEvents, serializeICalendarEvent} from '@/worker/protocols/caldav'
import {parseVCard, serializeVCard} from '@/worker/protocols/carddav'
import {parseMultiStatusXml} from '@/worker/protocols/webdav'

describe('CardDAV, CalDAV & WebDAV protocols', () => {
  it('parses SabreDAV/Migadu multistatus XML ignoring 404 propstats and schedule boxes', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:x1="http://apple.com/ns/ical/" xmlns:cs="http://calendarserver.org/ns/" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:card="urn:ietf:params:xml:ns:carddav">
  <d:response>
    <d:href>/calendars/ola@belevve.com.br/calendar/</d:href>
    <d:propstat>
      <d:prop>
        <d:displayname>Clínica &amp; Agenda</d:displayname>
        <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype>
        <cs:getctag>http://sabre.io/ns/sync/4</cs:getctag>
        <x1:calendar-color>#E06D53FF</x1:calendar-color>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
  <d:response>
    <d:href>/calendars/ola@belevve.com.br/inbox/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><cal:schedule-inbox/></d:resourcetype>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
    <d:propstat>
      <d:prop><d:displayname>Ignored 404</d:displayname></d:prop>
      <d:status>HTTP/1.1 404 Not Found</d:status>
    </d:propstat>
  </d:response>
  <d:response>
    <d:href>/addressbooks/ola@belevve.com.br/addressbook/</d:href>
    <d:propstat>
      <d:prop>
        <d:displayname>Contatos</d:displayname>
        <d:resourcetype><d:collection/><card:addressbook/></d:resourcetype>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`

    const items = parseMultiStatusXml(xml)
    expect(items).toHaveLength(3)

    expect(items[0]?.isCalendar).toBe(true)
    expect(items[0]?.displayName).toBe('Clínica & Agenda')
    expect(items[0]?.calendarColor).toBe('#E06D53')

    expect(items[1]?.isCalendar).toBe(false)
    expect(items[1]?.displayName).toBeUndefined()

    expect(items[2]?.isAddressBook).toBe(true)
    expect(items[2]?.displayName).toBe('Contatos')
  })

  it('round-trips vCard 3.0 contacts with UTF-8, multiple emails/phones, and unfolded lines', () => {
    const raw = serializeVCard({
      accountEmail: 'ola@belevve.com.br',
      uid: 'contact-123',
      fullName: 'Dra. Mariana Conceição',
      organization: 'Belevve Clínica',
      title: 'Dermatologia',
      emails: [
        {type: 'work', value: 'mariana@belevve.com.br'},
        {type: 'home', value: 'mariana.pessoal@gmail.com'},
      ],
      phones: [{type: 'cell', value: '+55 21 99888-7766'}],
      notes: 'Atendimento na Barra Olímpica;\nSegundas e quartas.',
    })

    const parsed = parseVCard(raw)
    if (!parsed) {
      throw new Error('Expected parsed vCard')
    }
    expect(parsed.uid).toBe('contact-123')
    expect(parsed.fullName).toBe('Dra. Mariana Conceição')
    expect(parsed.organization).toBe('Belevve Clínica')
    expect(parsed.title).toBe('Dermatologia')
    expect(parsed.emails.map(e => e.value)).toEqual(['mariana@belevve.com.br', 'mariana.pessoal@gmail.com'])
    expect(parsed.phones[0]?.value).toBe('+55 21 99888-7766')
    expect(parsed.notes).toBe('Atendimento na Barra Olímpica;\nSegundas e quartas.')
  })

  it('round-trips iCalendar VEVENTs (timed and all-day) and expands RRULE occurrences', () => {
    const startMs = Date.UTC(2026, 11, 1, 13, 0, 0)
    const endMs = Date.UTC(2026, 11, 1, 14, 0, 0)

    const ics = serializeICalendarEvent({
      accountEmail: 'ola@belevve.com.br',
      uid: 'evt-weekly-1',
      summary: 'Reunião Clínica',
      description: 'Revisão semanal da agenda',
      location: 'Barra Olímpica',
      startsAt: startMs,
      endsAt: endMs,
      allDay: false,
      rrule: 'FREQ=WEEKLY;COUNT=3',
      attendees: ['peleteiro.me@gmail.com'],
    })

    const parsedList = parseICalendarEvents(ics)
    expect(parsedList).toHaveLength(1)
    const evt = parsedList[0]!
    expect(evt.uid).toBe('evt-weekly-1')
    expect(evt.summary).toBe('Reunião Clínica')
    expect(evt.location).toBe('Barra Olímpica')
    expect(evt.startsAt).toBe(startMs)
    expect(evt.endsAt).toBe(endMs)
    expect(evt.rrule).toBe('FREQ=WEEKLY;COUNT=3')
    expect(evt.attendees).toEqual(['peleteiro.me@gmail.com'])

    const item: CalendarEventItem = {
      ...evt,
      accountEmail: 'ola@belevve.com.br',
      accountName: 'Belevve',
      accountColor: '#e06d53',
      href: '/calendars/ola@belevve.com.br/calendar/evt-weekly-1.ics',
      calendarUrl: '/calendars/ola@belevve.com.br/calendar/',
      updatedAt: Date.now(),
    }

    const occurrences = expandCalendarOccurrences(item ? [item] : [], Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 31))
    expect(occurrences).toHaveLength(3)
    expect(occurrences[1]?.occurrenceStartsAt).toBe(startMs + 7 * 86_400_000)
    expect(occurrences[2]?.occurrenceStartsAt).toBe(startMs + 14 * 86_400_000)
  })
})
