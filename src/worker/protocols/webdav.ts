import {Buffer} from 'node:buffer'

import {err, ok, type Result} from '@/shared/result'

export interface DavRequestOptions {
  method: 'PROPFIND' | 'REPORT' | 'PUT' | 'DELETE' | 'MKCOL' | 'GET'
  username: string
  password: string
  depth?: '0' | '1'
  contentType?: string
  body?: string
  ifMatch?: string
  ifNoneMatch?: string
}

export interface DavResponseMeta {
  status: number
  headers: Headers
  body: string
  finalUrl: string
}

export interface MultiStatusItem {
  href: string
  displayName?: string
  etag?: string
  ctag?: string
  calendarColor?: string
  isCollection: boolean
  isAddressBook: boolean
  isCalendar: boolean
  currentUserPrincipalHref?: string
  addressBookHomeSetHref?: string
  calendarHomeSetHref?: string
  addressData?: string
  calendarData?: string
}

export function resolveDavHref(baseUrl: string, href: string): string {
  return new URL(href, baseUrl).toString()
}

function buildBasicAuth(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`
}

export async function davRequest(targetUrl: string, opts: DavRequestOptions): Promise<Result<DavResponseMeta>> {
  let currentUrl = targetUrl
  const authHeader = buildBasicAuth(opts.username, opts.password)

  for (let redirectCount = 0; redirectCount <= 4; redirectCount += 1) {
    const headers = new Headers()
    headers.set('Authorization', authHeader)
    headers.set('User-Agent', 'Workflare-DAV/0.1')
    if (opts.depth !== undefined) {
      headers.set('Depth', opts.depth)
    }
    if (opts.contentType) {
      headers.set('Content-Type', opts.contentType)
    }
    if (opts.ifMatch) {
      headers.set('If-Match', opts.ifMatch)
    }
    if (opts.ifNoneMatch) {
      headers.set('If-None-Match', opts.ifNoneMatch)
    }

    let response: Response
    try {
      response = await fetch(currentUrl, {
        method: opts.method,
        headers,
        ...(opts.body !== undefined ? {body: opts.body} : {}),
        redirect: 'manual',
      })
    } catch (cause) {
      return err('DAV_ERROR', 'WebDAV network request failed', {
        url: currentUrl,
        method: opts.method,
        reason: cause instanceof Error ? cause.message : String(cause),
      })
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (location && redirectCount < 4) {
        currentUrl = new URL(location, currentUrl).toString()
        continue
      }
    }

    const body = await response.text()
    if (response.status === 401 || response.status === 403) {
      return err('UNAUTHORIZED', `WebDAV authentication rejected (${response.status})`, {url: currentUrl})
    }

    return ok({
      status: response.status,
      headers: response.headers,
      body,
      finalUrl: currentUrl,
    })
  }

  return err('DAV_ERROR', 'Too many WebDAV redirects', {url: targetUrl})
}

export function decodeXmlEntities(raw: string): string {
  const unwrapped = raw.trim().replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
  return unwrapped
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export function escapeXml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function matchTagInner(xml: string, localName: string): string | undefined {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`, 'i')
  const match = re.exec(xml)
  return match?.[1]
}

function hasSelfOrPairedTag(xml: string, localName: string): boolean {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?(?:\\/>|>)`, 'i')
  return re.test(xml)
}

export function parseMultiStatusXml(xml: string): MultiStatusItem[] {
  const items: MultiStatusItem[] = []
  const responseRe = /<(?:[a-zA-Z0-9_-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi

  for (const responseMatch of xml.matchAll(responseRe)) {
    const responseBody = responseMatch[1] ?? ''
    const rawHref = matchTagInner(responseBody, 'href')
    if (!rawHref) continue
    const href = decodeXmlEntities(rawHref.trim())

    // Concatenate only 2xx propstat blocks (ignore 404 Not Found propstats)
    const propstatRe = /<(?:[a-zA-Z0-9_-]+:)?propstat(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?propstat>/gi
    const okProps: string[] = []
    let sawPropstat = false
    for (const psMatch of responseBody.matchAll(propstatRe)) {
      sawPropstat = true
      const psBody = psMatch[1] ?? ''
      const statusText = matchTagInner(psBody, 'status') ?? ''
      if (/\b2\d\d\b/.test(statusText) || !statusText) {
        const propInner = matchTagInner(psBody, 'prop')
        if (propInner) okProps.push(propInner)
      }
    }
    const propXml = sawPropstat ? okProps.join('\n') : responseBody

    const resourceTypeXml = matchTagInner(propXml, 'resourcetype') ?? ''
    const isCollection = hasSelfOrPairedTag(resourceTypeXml, 'collection')
    const isAddressBook = hasSelfOrPairedTag(resourceTypeXml, 'addressbook')
    const isScheduleBox =
      hasSelfOrPairedTag(resourceTypeXml, 'schedule-inbox') ||
      hasSelfOrPairedTag(resourceTypeXml, 'schedule-outbox') ||
      hasSelfOrPairedTag(resourceTypeXml, 'notification')
    const isCalendar = hasSelfOrPairedTag(resourceTypeXml, 'calendar') && !isScheduleBox

    const displayNameRaw = matchTagInner(propXml, 'displayname')
    const etagRaw = matchTagInner(propXml, 'getetag')
    const ctagRaw = matchTagInner(propXml, 'getctag') ?? matchTagInner(propXml, 'sync-token')
    const colorRaw = matchTagInner(propXml, 'calendar-color')
    const principalXml = matchTagInner(propXml, 'current-user-principal')
    const addressHomeXml = matchTagInner(propXml, 'addressbook-home-set')
    const calendarHomeXml = matchTagInner(propXml, 'calendar-home-set')
    const addressDataRaw = matchTagInner(propXml, 'address-data')
    const calendarDataRaw = matchTagInner(propXml, 'calendar-data')

    const principalHref = principalXml ? matchTagInner(principalXml, 'href') : undefined
    const addressHomeHref = addressHomeXml ? matchTagInner(addressHomeXml, 'href') : undefined
    const calendarHomeHref = calendarHomeXml ? matchTagInner(calendarHomeXml, 'href') : undefined

    const displayName = displayNameRaw ? decodeXmlEntities(displayNameRaw).trim() : undefined
    const etag = etagRaw ? decodeXmlEntities(etagRaw).trim() : undefined
    const ctag = ctagRaw ? decodeXmlEntities(ctagRaw).trim() : undefined
    const calendarColor = colorRaw ? decodeXmlEntities(colorRaw).trim().slice(0, 7) : undefined

    items.push({
      href,
      ...(displayName ? {displayName} : {}),
      ...(etag ? {etag} : {}),
      ...(ctag ? {ctag} : {}),
      ...(calendarColor && /^#[0-9a-fA-F]{6}$/.test(calendarColor) ? {calendarColor} : {}),
      isCollection,
      isAddressBook,
      isCalendar,
      ...(principalHref ? {currentUserPrincipalHref: decodeXmlEntities(principalHref).trim()} : {}),
      ...(addressHomeHref ? {addressBookHomeSetHref: decodeXmlEntities(addressHomeHref).trim()} : {}),
      ...(calendarHomeHref ? {calendarHomeSetHref: decodeXmlEntities(calendarHomeHref).trim()} : {}),
      ...(addressDataRaw ? {addressData: decodeXmlEntities(addressDataRaw)} : {}),
      ...(calendarDataRaw ? {calendarData: decodeXmlEntities(calendarDataRaw)} : {}),
    })
  }

  return items
}

export interface DiscoveredDavHomes {
  principalUrl: string
  addressBookHomeUrl?: string
  calendarHomeUrl?: string
}

export async function discoverDavHomes(davBaseUrl: string, username: string, password: string): Promise<Result<DiscoveredDavHomes>> {
  const rootBody = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:current-user-principal/>
  </d:prop>
</d:propfind>`

  const wellKnownUrl = resolveDavHref(davBaseUrl, '/.well-known/carddav')
  let rootRes = await davRequest(wellKnownUrl, {
    method: 'PROPFIND',
    username,
    password,
    depth: '0',
    contentType: 'application/xml; charset=utf-8',
    body: rootBody,
  })

  if (!rootRes.ok || rootRes.data.status >= 400) {
    rootRes = await davRequest(davBaseUrl, {
      method: 'PROPFIND',
      username,
      password,
      depth: '0',
      contentType: 'application/xml; charset=utf-8',
      body: rootBody,
    })
  }

  if (!rootRes.ok) {
    return rootRes
  }
  if (rootRes.data.status >= 400) {
    return err('DAV_ERROR', `WebDAV principal discovery failed (${rootRes.data.status})`)
  }

  const rootItems = parseMultiStatusXml(rootRes.data.body)
  const principalHref = rootItems.find(i => i.currentUserPrincipalHref)?.currentUserPrincipalHref
  const principalUrl = principalHref ? resolveDavHref(rootRes.data.finalUrl, principalHref) : rootRes.data.finalUrl

  const homePropfind = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:cal="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <card:addressbook-home-set/>
    <cal:calendar-home-set/>
  </d:prop>
</d:propfind>`

  const principalRes = await davRequest(principalUrl, {
    method: 'PROPFIND',
    username,
    password,
    depth: '0',
    contentType: 'application/xml; charset=utf-8',
    body: homePropfind,
  })

  if (!principalRes.ok) {
    return principalRes
  }

  const homeItems = parseMultiStatusXml(principalRes.data.body)
  const addrHref = homeItems.find(i => i.addressBookHomeSetHref)?.addressBookHomeSetHref
  const calHref = homeItems.find(i => i.calendarHomeSetHref)?.calendarHomeSetHref

  return ok({
    principalUrl,
    ...(addrHref ? {addressBookHomeUrl: resolveDavHref(principalRes.data.finalUrl, addrHref)} : {}),
    ...(calHref ? {calendarHomeUrl: resolveDavHref(principalRes.data.finalUrl, calHref)} : {}),
  })
}
