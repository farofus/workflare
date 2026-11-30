import {nanoid} from 'nanoid'

import type {SenderIdentity} from '@/shared/config'
import type {OutboundAttachment} from '@/shared/types'

export interface BuildMimeOptions {
  from: SenderIdentity
  to: string[]
  cc: string[]
  subject: string
  textBody: string
  htmlBody?: string
  inReplyTo?: string
  references?: string[]
  attachments?: OutboundAttachment[]
}

export interface BuiltMimeMessage {
  messageId: string
  raw: string
}

function hasNonAscii(input: string): boolean {
  for (let i = 0; i < input.length; i += 1) {
    if (input.charCodeAt(i) > 127) {
      return true
    }
  }
  return false
}

export function encodeHeaderWord(value: string): string {
  const sanitized = value.replace(/[\r\n]+/g, ' ').trim()
  if (!hasNonAscii(sanitized)) {
    return sanitized
  }
  const b64 = Buffer.from(sanitized, 'utf8').toString('base64')
  return `=?UTF-8?B?${b64}?=`
}

function formatAddressHeader(email: string, displayName?: string): string {
  const cleanEmail = email.replace(/[\r\n<>]+/g, '').trim()
  if (!displayName || displayName.trim().length === 0) {
    return `<${cleanEmail}>`
  }
  const cleanName = displayName.replace(/[\r\n"]+/g, ' ').trim()
  if (hasNonAscii(cleanName)) {
    return `${encodeHeaderWord(cleanName)} <${cleanEmail}>`
  }
  return `"${cleanName}" <${cleanEmail}>`
}

function wrapBase64Lines(input: string, lineLength = 76): string {
  const clean = input.replace(/\s+/g, '')
  const lines: string[] = []
  for (let i = 0; i < clean.length; i += lineLength) {
    lines.push(clean.slice(i, i + lineLength))
  }
  return lines.join('\r\n')
}

function encodeBase64Utf8(text: string): string {
  return wrapBase64Lines(Buffer.from(text, 'utf8').toString('base64'))
}

export function buildMimeMessage(options: BuildMimeOptions): BuiltMimeMessage {
  const domain = options.from.email.split('@')[1] ?? 'workflare.local'
  const messageId = `<${nanoid(21)}@${domain}>`
  const dateHeader = new Date().toUTCString()

  const headers: string[] = [
    `From: ${formatAddressHeader(options.from.email, options.from.displayName)}`,
    `To: ${options.to.map(addr => formatAddressHeader(addr)).join(', ')}`,
  ]

  if (options.cc.length > 0) {
    headers.push(`Cc: ${options.cc.map(addr => formatAddressHeader(addr)).join(', ')}`)
  }

  headers.push(`Subject: ${encodeHeaderWord(options.subject || '(no subject)')}`)
  headers.push(`Date: ${dateHeader}`)
  headers.push(`Message-ID: ${messageId}`)

  if (options.inReplyTo) {
    headers.push(`In-Reply-To: ${options.inReplyTo.replace(/[\r\n]+/g, '')}`)
  }
  if (options.references && options.references.length > 0) {
    const refs = options.references.map(r => r.replace(/[\r\n]+/g, '')).join(' ')
    headers.push(`References: ${refs}`)
  }

  headers.push('MIME-Version: 1.0')

  const attachments = options.attachments ?? []
  const altBoundary = `wf_alt_${nanoid(16)}`
  const mixedBoundary = `wf_mix_${nanoid(16)}`

  const buildAlternativeBody = (): string => {
    if (!options.htmlBody) {
      return ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', encodeBase64Utf8(options.textBody)].join('\r\n')
    }
    return [
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      '',
      `--${altBoundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Utf8(options.textBody),
      `--${altBoundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Utf8(options.htmlBody),
      `--${altBoundary}--`,
    ].join('\r\n')
  }

  if (attachments.length === 0) {
    const raw = `${headers.join('\r\n')}\r\n${buildAlternativeBody()}\r\n`
    return {messageId, raw}
  }

  const parts: string[] = [...headers, `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`, '', `--${mixedBoundary}`, buildAlternativeBody()]

  for (const att of attachments) {
    const safeFilename = encodeHeaderWord(att.filename.replace(/["\r\n]/g, '_'))
    parts.push(
      `--${mixedBoundary}`,
      `Content-Type: ${att.mimeType}; name="${safeFilename}"`,
      `Content-Disposition: attachment; filename="${safeFilename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64Lines(att.base64Content),
    )
  }

  parts.push(`--${mixedBoundary}--`, '')
  return {messageId, raw: parts.join('\r\n')}
}

export function normalizeSubjectForThread(subject: string): string {
  return subject
    .replace(/^(\s*(re|fwd|fw|enc|res)\s*(\[\d+\])?:\s*)+/gi, '')
    .trim()
    .toLowerCase()
}

export function computeThreadId(messageId: string, inReplyTo: string | undefined, references: string[], subject: string): string {
  const rootRef = references[0] ?? inReplyTo
  if (rootRef && rootRef.length > 0) {
    return rootRef
  }
  const normalizedSubj = normalizeSubjectForThread(subject)
  if (normalizedSubj.length > 3) {
    return `subj:${normalizedSubj}`
  }
  return messageId
}

export function extractTextSnippet(textContent?: string, htmlContent?: string, maxLen = 160): string {
  const source =
    textContent && textContent.trim().length > 0
      ? textContent
      : (htmlContent ?? '')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')

  const collapsed = source.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxLen) {
    return collapsed
  }
  return `${collapsed.slice(0, maxLen - 1)}…`
}
