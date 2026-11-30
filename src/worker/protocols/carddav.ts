import {Buffer} from 'node:buffer'

import type {AddressBookSummary, ContactEmailItem, ContactFieldItem, UpsertContactInput} from '@/shared/dav-types'
import {err, ok, type Result} from '@/shared/result'
import {davRequest, discoverDavHomes, parseMultiStatusXml, resolveDavHref} from '@/worker/protocols/webdav'

export interface ParsedVCardRecord {
  uid: string
  fullName: string
  firstName?: string
  lastName?: string
  emails: ContactEmailItem[]
  phones: ContactFieldItem[]
  organization?: string
  title?: string
  notes?: string
  vcardRaw: string
}

export interface SyncedContactRecord extends ParsedVCardRecord {
  href: string
  etag?: string
  addressBookUrl: string
}

function unescapeVCardValue(val: string): string {
  return val
    .replace(/\\[nN]/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim()
}

function escapeVCardValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,')
}

function decodeQuotedPrintable(input: string): string {
  const softJoined = input.replace(/=\r?\n/g, '')
  const bytes: number[] = []
  for (let i = 0; i < softJoined.length; i += 1) {
    const ch = softJoined[i]
    const hex = softJoined.slice(i + 1, i + 3)
    if (ch === '=' && /^[0-9a-fA-F]{2}$/.test(hex)) {
      bytes.push(Number.parseInt(hex, 16))
      i += 2
    } else {
      const encoded = Buffer.from(ch ?? '', 'utf8')
      for (const b of encoded) bytes.push(b)
    }
  }
  return Buffer.from(bytes).toString('utf8')
}

function extractTypeParam(params: string[]): string | undefined {
  const types: string[] = []
  for (const p of params) {
    const eqIdx = p.indexOf('=')
    if (eqIdx >= 0) {
      const k = p.slice(0, eqIdx).trim().toUpperCase()
      const v = p.slice(eqIdx + 1).trim()
      if (k === 'TYPE') {
        for (const sub of v.split(',')) {
          const clean = sub.replace(/^"|"$/g, '').trim().toLowerCase()
          if (clean && clean !== 'internet' && clean !== 'voice' && clean !== 'pref') {
            types.push(clean)
          }
        }
      }
    } else {
      const clean = p.trim().toLowerCase()
      if (clean && clean !== 'internet' && clean !== 'voice' && clean !== 'pref' && !clean.startsWith('charset')) {
        types.push(clean)
      }
    }
  }
  return types[0]
}

export function parseVCard(raw: string): ParsedVCardRecord | undefined {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '')
  const lines = normalized
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
  if (!lines.some(l => /^BEGIN:VCARD$/i.test(l))) {
    return undefined
  }

  let uid = ''
  let fullName = ''
  let firstName: string | undefined
  let lastName: string | undefined
  let organization: string | undefined
  let title: string | undefined
  let notes: string | undefined
  const emails: ContactEmailItem[] = []
  const phones: ContactFieldItem[] = []

  for (const line of lines) {
    if (/^(BEGIN|END|VERSION):/i.test(line)) continue
    const colonIdx = line.indexOf(':')
    if (colonIdx <= 0) continue

    const rawLeft = line.slice(0, colonIdx)
    let rawValue = line.slice(colonIdx + 1)

    // Strip optional vCard group prefix like `item1.EMAIL;...`
    const leftWithoutGroup = rawLeft.includes('.') ? rawLeft.slice(rawLeft.indexOf('.') + 1) : rawLeft
    const parts = leftWithoutGroup.split(';')
    const propName = (parts[0] ?? '').toUpperCase()
    const params = parts.slice(1)

    if (params.some(p => /ENCODING=QUOTED-PRINTABLE/i.test(p))) {
      rawValue = decodeQuotedPrintable(rawValue)
    }

    if (propName === 'UID') {
      uid = unescapeVCardValue(rawValue)
    } else if (propName === 'FN') {
      fullName = unescapeVCardValue(rawValue)
    } else if (propName === 'N') {
      const nParts = rawValue.split(';')
      const family = unescapeVCardValue(nParts[0] ?? '')
      const given = unescapeVCardValue(nParts[1] ?? '')
      if (given) firstName = given
      if (family) lastName = family
    } else if (propName === 'EMAIL') {
      const addr = unescapeVCardValue(rawValue)
        .replace(/^mailto:/i, '')
        .trim()
      if (addr) {
        const type = extractTypeParam(params)
        emails.push({value: addr, ...(type ? {type} : {})})
      }
    } else if (propName === 'TEL') {
      const tel = unescapeVCardValue(rawValue).replace(/^tel:/i, '').trim()
      if (tel) {
        const type = extractTypeParam(params)
        phones.push({value: tel, ...(type ? {type} : {})})
      }
    } else if (propName === 'ORG') {
      const org = unescapeVCardValue(rawValue.split(';')[0] ?? '')
      if (org) organization = org
    } else if (propName === 'TITLE') {
      const t = unescapeVCardValue(rawValue)
      if (t) title = t
    } else if (propName === 'NOTE') {
      const n = unescapeVCardValue(rawValue)
      if (n) notes = n
    }
  }

  if (!fullName) {
    fullName = [firstName, lastName].filter(Boolean).join(' ') || emails[0]?.value || phones[0]?.value || 'Unnamed Contact'
  }
  if (!uid) {
    uid = crypto.randomUUID()
  }

  return {
    uid,
    fullName,
    ...(firstName ? {firstName} : {}),
    ...(lastName ? {lastName} : {}),
    emails,
    phones,
    ...(organization ? {organization} : {}),
    ...(title ? {title} : {}),
    ...(notes ? {notes} : {}),
    vcardRaw: raw,
  }
}

export function serializeVCard(input: UpsertContactInput & {uid: string}): string {
  const fullName = input.fullName.trim()
  const nameTokens = fullName.split(/\s+/).filter(Boolean)
  const firstName = input.firstName?.trim() || nameTokens[0] || ''
  const lastName = input.lastName?.trim() || (nameTokens.length > 1 ? nameTokens.slice(1).join(' ') : '')
  const revIso = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z')

  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'PRODID:-//Workflare//CardDAV 0.1//EN',
    `UID:${escapeVCardValue(input.uid)}`,
    `FN:${escapeVCardValue(fullName)}`,
    `N:${escapeVCardValue(lastName)};${escapeVCardValue(firstName)};;;`,
  ]

  if (input.organization?.trim()) {
    lines.push(`ORG:${escapeVCardValue(input.organization.trim())}`)
  }
  if (input.title?.trim()) {
    lines.push(`TITLE:${escapeVCardValue(input.title.trim())}`)
  }
  for (const email of input.emails) {
    const typeUpper = (email.type?.trim() || 'WORK').toUpperCase().replace(/[^A-Z0-9-]/g, '')
    lines.push(`EMAIL;TYPE=INTERNET;TYPE=${typeUpper || 'WORK'}:${email.value.trim()}`)
  }
  for (const phone of input.phones) {
    const typeUpper = (phone.type?.trim() || 'CELL').toUpperCase().replace(/[^A-Z0-9-]/g, '')
    lines.push(`TEL;TYPE=${typeUpper || 'CELL'}:${escapeVCardValue(phone.value.trim())}`)
  }
  if (input.notes?.trim()) {
    lines.push(`NOTE:${escapeVCardValue(input.notes.trim())}`)
  }
  lines.push(`REV:${revIso}`, 'END:VCARD')

  return `${lines.join('\r\n')}\r\n`
}

export async function syncCardDavAccount(
  davBaseUrl: string,
  username: string,
  password: string,
): Promise<Result<{addressBooks: AddressBookSummary[]; contacts: SyncedContactRecord[]}>> {
  const homesRes = await discoverDavHomes(davBaseUrl, username, password)
  if (!homesRes.ok) {
    return homesRes
  }

  const homeUrl = homesRes.data.addressBookHomeUrl ?? resolveDavHref(davBaseUrl, `/addressbooks/${encodeURIComponent(username)}/`)

  const listBody = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/">
  <d:prop>
    <d:displayname/>
    <d:resourcetype/>
    <cs:getctag/>
    <d:sync-token/>
  </d:prop>
</d:propfind>`

  const booksRes = await davRequest(homeUrl, {
    method: 'PROPFIND',
    username,
    password,
    depth: '1',
    contentType: 'application/xml; charset=utf-8',
    body: listBody,
  })

  if (!booksRes.ok) {
    return booksRes
  }

  const now = Date.now()
  const bookItems = parseMultiStatusXml(booksRes.data.body).filter(item => item.isAddressBook)
  const addressBooks: AddressBookSummary[] = bookItems.map(item => ({
    url: resolveDavHref(booksRes.data.finalUrl, item.href),
    displayName: item.displayName || 'Contacts',
    ...(item.ctag ? {ctag: item.ctag} : {}),
    updatedAt: now,
  }))

  const reportBody = `<?xml version="1.0" encoding="utf-8"?>
<card:addressbook-query xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav">
  <d:prop>
    <d:getetag/>
    <card:address-data/>
  </d:prop>
</card:addressbook-query>`

  const contacts: SyncedContactRecord[] = []
  for (const book of addressBooks) {
    const rep = await davRequest(book.url, {
      method: 'REPORT',
      username,
      password,
      depth: '1',
      contentType: 'application/xml; charset=utf-8',
      body: reportBody,
    })
    if (!rep.ok || rep.data.status >= 400) continue

    for (const item of parseMultiStatusXml(rep.data.body)) {
      if (!item.addressData) continue
      const parsed = parseVCard(item.addressData)
      if (!parsed) continue
      contacts.push({
        ...parsed,
        href: resolveDavHref(book.url, item.href),
        ...(item.etag ? {etag: item.etag} : {}),
        addressBookUrl: book.url,
      })
    }
  }

  return ok({addressBooks, contacts})
}

export async function putCardDavContact(opts: {
  davBaseUrl: string
  username: string
  password: string
  addressBookUrl: string
  input: UpsertContactInput
}): Promise<Result<SyncedContactRecord>> {
  const uid = opts.input.uid?.trim() || crypto.randomUUID()
  const vcardRaw = serializeVCard({...opts.input, uid})
  const baseBook = opts.addressBookUrl.endsWith('/') ? opts.addressBookUrl : `${opts.addressBookUrl}/`
  const targetUrl = opts.input.href ? resolveDavHref(opts.davBaseUrl, opts.input.href) : `${baseBook}${encodeURIComponent(uid)}.vcf`

  const putRes = await davRequest(targetUrl, {
    method: 'PUT',
    username: opts.username,
    password: opts.password,
    contentType: 'text/vcard; charset=utf-8',
    body: vcardRaw,
    ...(opts.input.href && opts.input.etag ? {ifMatch: opts.input.etag} : {}),
  })

  if (!putRes.ok) {
    return putRes
  }
  if (putRes.data.status >= 400) {
    return err('DAV_ERROR', `CardDAV PUT failed (${putRes.data.status})`, {url: targetUrl})
  }

  const parsed = parseVCard(vcardRaw)
  if (!parsed) {
    return err('VALIDATION_ERROR', 'Failed to parse generated vCard')
  }

  const nextEtag = putRes.data.headers.get('etag')?.trim() || opts.input.etag
  return ok({
    ...parsed,
    href: putRes.data.finalUrl,
    ...(nextEtag ? {etag: nextEtag} : {}),
    addressBookUrl: opts.addressBookUrl,
  })
}

export async function deleteCardDavContact(opts: {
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
    return err('DAV_ERROR', `CardDAV DELETE failed (${delRes.data.status})`, {url: targetUrl})
  }
  return ok({deleted: true})
}
