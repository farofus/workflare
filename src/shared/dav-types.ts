import {z} from 'zod'

export const ContactFieldItemSchema = z.object({
  type: z.string().trim().max(32).optional(),
  value: z.string().trim().min(1).max(256),
})
export type ContactFieldItem = z.infer<typeof ContactFieldItemSchema>

export const ContactEmailItemSchema = z.object({
  type: z.string().trim().max(32).optional(),
  value: z.email(),
})
export type ContactEmailItem = z.infer<typeof ContactEmailItemSchema>

export interface AddressBookSummary {
  url: string
  displayName: string
  ctag?: string
  updatedAt: number
}

export interface ContactItem {
  accountEmail: string
  accountName: string
  accountColor: string
  uid: string
  href: string
  etag?: string
  addressBookUrl: string
  fullName: string
  firstName?: string
  lastName?: string
  emails: ContactEmailItem[]
  phones: ContactFieldItem[]
  organization?: string
  title?: string
  notes?: string
  updatedAt: number
}

export interface ContactsListResponse {
  contacts: ContactItem[]
  addressBooks: Array<AddressBookSummary & {accountEmail: string}>
  syncedAt: number
}

export const ContactsQuerySchema = z.object({
  account: z.string().default('all'),
  q: z.string().trim().max(200).optional(),
  sync: z.enum(['true', 'false']).optional(),
})
export type ContactsQuery = z.infer<typeof ContactsQuerySchema>

export const UpsertContactSchema = z.object({
  accountEmail: z.email(),
  uid: z.string().trim().min(1).max(128).optional(),
  href: z.string().trim().max(512).optional(),
  etag: z.string().trim().max(256).optional(),
  addressBookUrl: z.string().trim().max(512).optional(),
  fullName: z.string().trim().min(1).max(200),
  firstName: z.string().trim().max(120).optional(),
  lastName: z.string().trim().max(120).optional(),
  emails: z.array(ContactEmailItemSchema).max(10).default([]),
  phones: z.array(ContactFieldItemSchema).max(10).default([]),
  organization: z.string().trim().max(200).optional(),
  title: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(5000).optional(),
})
export type UpsertContactInput = z.infer<typeof UpsertContactSchema>

export const DeleteDavResourceQuerySchema = z.object({
  href: z.string().trim().min(1).max(512),
  etag: z.string().trim().max(256).optional(),
})
export type DeleteDavResourceQuery = z.infer<typeof DeleteDavResourceQuerySchema>

export const RecurrenceFreqSchema = z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'])
export type RecurrenceFreq = z.infer<typeof RecurrenceFreqSchema>

export interface CalendarSummary {
  url: string
  displayName: string
  color?: string
  ctag?: string
  updatedAt: number
}

export interface CalendarEventItem {
  accountEmail: string
  accountName: string
  accountColor: string
  uid: string
  href: string
  etag?: string
  calendarUrl: string
  calendarName?: string
  summary: string
  description?: string
  location?: string
  startsAt: number
  endsAt: number
  allDay: boolean
  rrule?: string
  attendees: string[]
  updatedAt: number
}

export interface CalendarEventsListResponse {
  events: CalendarEventItem[]
  calendars: Array<CalendarSummary & {accountEmail: string; accountColor: string; accountName: string}>
  syncedAt: number
}

export const CalendarEventsQuerySchema = z.object({
  account: z.string().default('all'),
  sync: z.enum(['true', 'false']).optional(),
})
export type CalendarEventsQuery = z.infer<typeof CalendarEventsQuerySchema>

export const UpsertCalendarEventSchema = z
  .object({
    accountEmail: z.email(),
    uid: z.string().trim().min(1).max(128).optional(),
    href: z.string().trim().max(512).optional(),
    etag: z.string().trim().max(256).optional(),
    calendarUrl: z.string().trim().max(512).optional(),
    summary: z.string().trim().min(1).max(300),
    description: z.string().trim().max(10_000).optional(),
    location: z.string().trim().max(500).optional(),
    startsAt: z.number().int(),
    endsAt: z.number().int(),
    allDay: z.boolean().default(false),
    rrule: z.string().trim().max(256).optional(),
    attendees: z.array(z.email()).max(50).default([]),
  })
  .refine(val => val.endsAt >= val.startsAt, {
    message: 'endsAt must be greater than or equal to startsAt',
    path: ['endsAt'],
  })
export type UpsertCalendarEventInput = z.infer<typeof UpsertCalendarEventSchema>
