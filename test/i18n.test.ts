import {describe, expect, it} from 'vitest'

import {
  formatLocalizedFolderName,
  formatLocalizedFolderPath,
  formatMessageTimestamp,
  getTranslations,
  matchLocaleTag,
  resolvePreferredLocale,
  SUPPORTED_LOCALES,
} from '@/client/i18n'
import {normalizeSupportedLocale, parseWorkflareConfig} from '@/shared/config'
import type {FolderSummary} from '@/shared/types'

describe('i18n (en, pt, es)', () => {
  it('matches BCP-47 language tags to supported locales', () => {
    expect(matchLocaleTag('en-US')).toBe('en')
    expect(matchLocaleTag('pt-BR')).toBe('pt')
    expect(matchLocaleTag('pt_PT')).toBe('pt')
    expect(matchLocaleTag('es-MX')).toBe('es')
    expect(matchLocaleTag('fr-FR')).toBeUndefined()
    expect(matchLocaleTag(undefined)).toBeUndefined()
  })

  it('resolves locale precedence: stored > defaultLocale > browserLanguages > en', () => {
    expect(
      resolvePreferredLocale({
        storedLocale: 'es',
        browserLanguages: ['pt-BR', 'en-US'],
        defaultLocale: 'pt',
      }),
    ).toBe('es')

    expect(
      resolvePreferredLocale({
        browserLanguages: ['en-US'],
        defaultLocale: 'pt',
      }),
    ).toBe('pt')

    expect(
      resolvePreferredLocale({
        browserLanguages: ['fr-FR', 'pt-BR', 'en-US'],
      }),
    ).toBe('pt')

    expect(resolvePreferredLocale({browserLanguages: ['ja-JP']})).toBe('en')
  })

  it('provides complete localized dictionaries and plural formatters for en, pt, and es', () => {
    for (const code of SUPPORTED_LOCALES) {
      const t = getTranslations(code)
      expect(t.nav.mail.length).toBeGreaterThan(0)
      expect(t.list.threadsCount(1).length).toBeGreaterThan(0)
      expect(t.list.threadsCount(3).length).toBeGreaterThan(0)
      expect(t.reader.blockedRemoteImages(1)).not.toBe(t.reader.blockedRemoteImages(2))
      expect(t.toasts.bulkApplied(1)).not.toBe(t.toasts.bulkApplied(4))
    }

    expect(getTranslations('en').nav.compose).toBe('Compose')
    expect(getTranslations('pt').nav.compose).toBe('Escrever')
    expect(getTranslations('es').nav.compose).toBe('Redactar')
  })

  it('localizes special-use IMAP folders while preserving custom folder names', () => {
    const folders: FolderSummary[] = [
      {path: 'INBOX', name: 'INBOX', specialUse: 'inbox', totalMessages: 4, unreadMessages: 1, updatedAt: 1},
      {path: 'Archive', name: 'Archive', specialUse: 'archive', totalMessages: 10, unreadMessages: 0, updatedAt: 1},
      {path: 'Trash', name: 'Trash', specialUse: 'trash', totalMessages: 2, unreadMessages: 0, updatedAt: 1},
      {path: 'Clients/VIP', name: 'Clients/VIP', totalMessages: 5, unreadMessages: 2, updatedAt: 1},
    ]

    const tPt = getTranslations('pt')
    const tEs = getTranslations('es')

    expect(formatLocalizedFolderName(folders[1]!, tPt)).toBe('Concluídos (Arquivo)')
    expect(formatLocalizedFolderName(folders[2]!, tEs)).toBe('Papelera')
    expect(formatLocalizedFolderName(folders[3]!, tPt)).toBe('Clients/VIP')

    expect(formatLocalizedFolderPath('INBOX', folders, tPt)).toBe('Caixa de Entrada')
    expect(formatLocalizedFolderPath('Trash', folders, tEs)).toBe('Papelera')
    expect(formatLocalizedFolderPath('Clients/VIP', folders, tEs)).toBe('Clients/VIP')
  })

  it('formats message dates per locale and validates optional defaultLocale in WORKFLARE_CONFIG', () => {
    const ts = Date.UTC(2026, 10, 15, 14, 30)
    expect(formatMessageTimestamp(ts, 'en', 'full')).toContain('2026')
    expect(formatMessageTimestamp(ts, 'pt', 'full')).toContain('2026')
    expect(formatMessageTimestamp(ts, 'es', 'full')).toContain('2026')

    const parsed = parseWorkflareConfig(
      JSON.stringify({
        defaultLocale: 'pt-BR',
        servers: {
          migadu: {
            imap: {host: 'imap.migadu.com', port: 993, tls: true},
            smtp: {host: 'smtp.migadu.com', port: 465, tls: true},
          },
        },
        accounts: {
          'ola@example.com': {
            server: 'migadu',
            password: 'secret',
            displayName: 'Example',
          },
        },
        users: {
          'operator@example.com': {
            'ola@example.com': 'admin',
          },
        },
      }),
    )

    if (!parsed.ok) {
      throw new Error('Expected valid config')
    }
    expect(parsed.data.defaultLocale).toBe('pt-BR')
    expect(normalizeSupportedLocale(parsed.data.defaultLocale)).toBe('pt')
  })
})
