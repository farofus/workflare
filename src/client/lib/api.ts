import {hc} from 'hono/client'

import type {AppError, Result} from '@/shared/result'
import type {
  AccountFoldersResponse,
  CalendarEventItem,
  CalendarEventsListResponse,
  ContactItem,
  ContactsListResponse,
  MessageDetail,
  MessagesListResponse,
  MutateMessageInput,
  SendMailInput,
  SessionInfo,
  UpsertCalendarEventInput,
  UpsertContactInput,
} from '@/shared/types'
import type {ApiAppType} from '@/worker/index'

let activeDevUserOverride: string | undefined

export function setDevUserOverride(email: string | undefined): void {
  activeDevUserOverride = email
}

export function getDevUserOverride(): string | undefined {
  return activeDevUserOverride
}

const rpcClient = hc<ApiAppType>('/', {
  headers: (): Record<string, string> => (activeDevUserOverride ? {'x-dev-user': activeDevUserOverride} : {}),
})

async function unwrapRpcResponse<T>(responsePromise: Promise<{ok: boolean; status: number; json: () => Promise<Result<T, AppError>>}>): Promise<T> {
  const res = await responsePromise
  const payload = await res.json()
  if (!res.ok || !payload.ok) {
    const message = !payload.ok ? payload.error.message : `Request failed (${res.status})`
    throw new Error(message)
  }
  return payload.data
}

export function fetchSession(): Promise<SessionInfo> {
  return unwrapRpcResponse(rpcClient.api.session.$get())
}

export function fetchAccountFolders(accountEmail: string, forceSync = false): Promise<AccountFoldersResponse> {
  return unwrapRpcResponse(
    rpcClient.api.accounts[':account'].folders.$get({
      param: {account: encodeURIComponent(accountEmail)},
      query: forceSync ? {sync: 'true'} : {},
    }),
  )
}

export function fetchMessages(params: {
  account: string
  folder: string
  q?: string
  starredOnly?: boolean
  unreadOnly?: boolean
  limit?: number
  sync?: boolean
}): Promise<MessagesListResponse> {
  return unwrapRpcResponse(
    rpcClient.api.messages.$get({
      query: {
        account: params.account,
        folder: params.folder,
        limit: String(params.limit ?? 100),
        starredOnly: params.starredOnly ? 'true' : 'false',
        unreadOnly: params.unreadOnly ? 'true' : 'false',
        ...(params.q ? {q: params.q} : {}),
        ...(params.sync ? {sync: 'true'} : {}),
      },
    }),
  )
}

export function fetchMessageDetail(accountEmail: string, folder: string, uid: number): Promise<MessageDetail> {
  return unwrapRpcResponse(
    rpcClient.api.accounts[':account'].messages[':uid'].$get({
      param: {account: encodeURIComponent(accountEmail), uid: String(uid)},
      query: {folder},
    }),
  )
}

export function triggerAccountSync(accountEmail: string, folder: string): Promise<{syncedAt: number}> {
  return unwrapRpcResponse(
    rpcClient.api.accounts[':account'].sync.$post({
      param: {account: encodeURIComponent(accountEmail)},
      json: {folder},
    }),
  )
}

export function mutateAccountMessages(accountEmail: string, input: MutateMessageInput): Promise<{updated: number}> {
  return unwrapRpcResponse(
    rpcClient.api.accounts[':account'].mutate.$post({
      param: {account: encodeURIComponent(accountEmail)},
      json: input,
    }),
  )
}

export function sendOutboundMail(input: SendMailInput): Promise<{messageId: string}> {
  return unwrapRpcResponse(
    rpcClient.api.send.$post({
      json: input,
    }),
  )
}

export function fetchContacts(params: {account: string; q?: string; sync?: boolean}): Promise<ContactsListResponse> {
  return unwrapRpcResponse(
    rpcClient.api.contacts.$get({
      query: {
        account: params.account,
        ...(params.q ? {q: params.q} : {}),
        ...(params.sync ? {sync: 'true'} : {}),
      },
    }),
  )
}

export function saveContact(input: UpsertContactInput): Promise<{contact?: ContactItem}> {
  return unwrapRpcResponse(
    rpcClient.api.contacts.$post({
      json: input,
    }),
  )
}

export function removeContact(accountEmail: string, href: string, etag?: string): Promise<{deleted: true}> {
  return unwrapRpcResponse(
    rpcClient.api.accounts[':account'].contacts.$delete({
      param: {account: encodeURIComponent(accountEmail)},
      query: {href, ...(etag ? {etag} : {})},
    }),
  )
}

export function fetchCalendarEvents(params: {account: string; sync?: boolean}): Promise<CalendarEventsListResponse> {
  return unwrapRpcResponse(
    rpcClient.api.calendar.events.$get({
      query: {
        account: params.account,
        ...(params.sync ? {sync: 'true'} : {}),
      },
    }),
  )
}

export function saveCalendarEvent(input: UpsertCalendarEventInput): Promise<{event?: CalendarEventItem}> {
  return unwrapRpcResponse(
    rpcClient.api.calendar.events.$post({
      json: input,
    }),
  )
}

export function removeCalendarEvent(accountEmail: string, href: string, etag?: string): Promise<{deleted: true}> {
  return unwrapRpcResponse(
    rpcClient.api.accounts[':account'].calendar.events.$delete({
      param: {account: encodeURIComponent(accountEmail)},
      query: {href, ...(etag ? {etag} : {})},
    }),
  )
}

export function buildAttachmentDownloadUrl(accountEmail: string, folder: string, uid: number, index: number): string {
  const sp = new URLSearchParams({
    folder,
    ...(activeDevUserOverride ? {devUser: activeDevUserOverride} : {}),
  })
  return `/api/accounts/${encodeURIComponent(accountEmail)}/messages/${uid}/attachments/${index}?${sp.toString()}`
}
