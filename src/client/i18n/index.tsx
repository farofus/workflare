import {createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode} from 'react'

import {format, isThisYear, isToday} from 'date-fns'
import {enUS, es as esLocale, ptBR} from 'date-fns/locale'

import {en, type Translations} from '@/client/i18n/en'
import {es} from '@/client/i18n/es'
import {pt} from '@/client/i18n/pt'
import {SupportedLocaleSchema, type SupportedLocale} from '@/shared/config'
import type {FolderSummary} from '@/shared/types'

export const SUPPORTED_LOCALES = ['en', 'pt', 'es'] as const satisfies readonly SupportedLocale[]

export const LOCALE_OPTIONS: ReadonlyArray<{code: SupportedLocale; short: string; label: string}> = [
  {code: 'en', short: 'EN', label: 'English'},
  {code: 'pt', short: 'PT', label: 'Português (BR)'},
  {code: 'es', short: 'ES', label: 'Español'},
]

const STORAGE_KEY = 'workflare:locale'

const DICTIONARIES: Record<SupportedLocale, Translations> = {
  en,
  pt,
  es,
}

const DATE_LOCALES = {
  en: enUS,
  pt: ptBR,
  es: esLocale,
} as const

export function matchLocaleTag(tag: string | undefined): SupportedLocale | undefined {
  if (!tag) return undefined
  const prefix = tag.trim().toLowerCase().split(/[-_]/)[0]
  const parsed = SupportedLocaleSchema.safeParse(prefix)
  return parsed.success ? parsed.data : undefined
}

export function resolvePreferredLocale(opts: {storedLocale?: string; browserLanguages?: readonly string[]; defaultLocale?: SupportedLocale}): SupportedLocale {
  const stored = matchLocaleTag(opts.storedLocale)
  if (stored) return stored

  if (opts.defaultLocale) return opts.defaultLocale

  if (opts.browserLanguages) {
    for (const lang of opts.browserLanguages) {
      const matched = matchLocaleTag(lang)
      if (matched) return matched
    }
  }

  return 'en'
}

export function getTranslations(locale: SupportedLocale): Translations {
  return DICTIONARIES[locale]
}

export function readStoredLocale(): SupportedLocale | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    return matchLocaleTag(window.localStorage.getItem(STORAGE_KEY) ?? undefined)
  } catch {
    return undefined
  }
}

export function detectInitialLocale(defaultLocale?: SupportedLocale): SupportedLocale {
  const stored = readStoredLocale()
  if (stored) return stored
  const browserLanguages = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : undefined
  return resolvePreferredLocale({browserLanguages, ...(defaultLocale ? {defaultLocale} : {})})
}

export function formatLocalizedFolderName(folder: Pick<FolderSummary, 'name' | 'specialUse'>, t: Translations): string {
  switch (folder.specialUse) {
    case 'inbox':
      return t.folders.inbox
    case 'sent':
      return t.folders.sent
    case 'drafts':
      return t.folders.drafts
    case 'archive':
      return t.folders.archive
    case 'trash':
      return t.folders.trash
    case 'junk':
      return t.folders.junk
    default:
      return folder.name
  }
}

export function formatLocalizedFolderPath(folderPath: string, folders: FolderSummary[], t: Translations): string {
  const matched = folders.find(f => f.path.toLowerCase() === folderPath.toLowerCase())
  if (matched) return formatLocalizedFolderName(matched, t)
  const upper = folderPath.toUpperCase()
  if (upper === 'INBOX') return t.folders.inbox
  if (upper === 'SENT') return t.folders.sent
  if (upper === 'DRAFTS') return t.folders.drafts
  if (upper === 'ARCHIVE') return t.folders.archive
  if (upper === 'TRASH') return t.folders.trash
  if (upper === 'JUNK' || upper === 'SPAM') return t.folders.junk
  return folderPath
}

export function formatThreadTimestamp(ts: number, locale: SupportedLocale): string {
  const d = new Date(ts)
  const dateLocale = DATE_LOCALES[locale]
  if (isToday(d)) return format(d, 'HH:mm', {locale: dateLocale})
  if (isThisYear(d)) return format(d, locale === 'en' ? 'MMM d' : 'd MMM', {locale: dateLocale})
  return format(d, 'yyyy-MM-dd', {locale: dateLocale})
}

export function formatMessageTimestamp(ts: number, locale: SupportedLocale, variant: 'short' | 'full'): string {
  const d = new Date(ts)
  const dateLocale = DATE_LOCALES[locale]
  if (variant === 'short') {
    return format(d, locale === 'en' ? 'MMM d, HH:mm' : 'd MMM, HH:mm', {locale: dateLocale})
  }
  return format(d, locale === 'en' ? 'MMM d, yyyy · HH:mm' : 'd MMM yyyy · HH:mm', {locale: dateLocale})
}

export function formatCalendarMonthHeading(date: Date, locale: SupportedLocale): string {
  const raw = format(date, 'MMMM yyyy', {locale: DATE_LOCALES[locale]})
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

export function formatCalendarDayHeading(date: Date, locale: SupportedLocale): string {
  const raw = format(date, locale === 'en' ? 'EEEE, MMM d' : "EEEE, d 'de' MMM", {locale: DATE_LOCALES[locale]})
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

export function getLocalizedWeekdays(locale: SupportedLocale): string[] {
  // Sunday (0) .. Saturday (6) starting from 2026-11-29 (Sunday)
  const baseSunday = new Date(2026, 10, 29, 12, 0, 0)
  return Array.from({length: 7}, (_, idx) => {
    const day = new Date(baseSunday.getTime() + idx * 86_400_000)
    return format(day, 'EEE', {locale: DATE_LOCALES[locale]}).replace(/\.$/, '')
  })
}

export interface I18nContextValue {
  locale: SupportedLocale
  setLocale: (next: SupportedLocale) => void
  applyServerDefaultLocale: (serverDefault?: SupportedLocale) => void
  t: Translations
}

const I18nContext = createContext<I18nContextValue | undefined>(undefined)

export function I18nProvider({children}: {children: ReactNode}) {
  const [userSelectedLocale, setUserSelectedLocale] = useState<SupportedLocale | undefined>(() => readStoredLocale())
  const [serverDefaultLocale, setServerDefaultLocale] = useState<SupportedLocale | undefined>(undefined)

  const locale = useMemo<SupportedLocale>(() => {
    if (userSelectedLocale) return userSelectedLocale
    return detectInitialLocale(serverDefaultLocale)
  }, [serverDefaultLocale, userSelectedLocale])

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale === 'pt' ? 'pt-BR' : locale
    }
  }, [locale])

  const setLocale = useCallback((next: SupportedLocale) => {
    setUserSelectedLocale(next)
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_KEY, next)
      } catch {
        // Ignore storage errors in restricted browsing contexts
      }
    }
  }, [])

  const applyServerDefaultLocale = useCallback((nextDefault?: SupportedLocale) => {
    if (nextDefault) {
      setServerDefaultLocale(nextDefault)
    }
  }, [])

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      applyServerDefaultLocale,
      t: getTranslations(locale),
    }),
    [applyServerDefaultLocale, locale, setLocale],
  )

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider')
  }
  return ctx
}
