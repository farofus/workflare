import type {AppError} from '@/shared/result'
import type {AccountFoldersResponse, MessageDetail, MessagesListResponse, MutateMessageInput, SendMailInput, SessionInfo} from '@/shared/types'

let activeDevUserOverride: string | undefined

export function setDevUserOverride(email: string | undefined): void {
  activeDevUserOverride = email
}

export function getDevUserOverride(): string | undefined {
  return activeDevUserOverride
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (activeDevUserOverride) {
    headers.set('x-dev-user', activeDevUserOverride)
  }

  const res = await fetch(path, {...init, headers})
  const json = (await res.json()) as {ok: boolean; data?: T; error?: AppError}
  if (!res.ok || !json.ok || json.data === undefined) {
    throw new Error(json.error?.message ?? `Request failed (${res.status})`)
  }
  return json.data
}

export function fetchSession(): Promise<SessionInfo> {
  return apiFetch<SessionInfo>('/api/session')
}

export function fetchAccountFolders(accountEmail: string, forceSync = false): Promise<AccountFoldersResponse> {
  const qs = forceSync ? '?sync=true' : ''
  return apiFetch<AccountFoldersResponse>(`/api/accounts/${encodeURIComponent(accountEmail)}/folders${qs}`)
}

export function fetchMessages(params: {
  account: string
  folder: string
  q?: string
  starredOnly?: boolean
  unreadOnly?: boolean
  sync?: boolean
}): Promise<MessagesListResponse> {
  const sp = new URLSearchParams({
    account: params.account,
    folder: params.folder,
    ...(params.q ? {q: params.q} : {}),
    ...(params.starredOnly ? {starredOnly: 'true'} : {}),
    ...(params.unreadOnly ? {unreadOnly: 'true'} : {}),
    ...(params.sync ? {sync: 'true'} : {}),
  })
  return apiFetch<MessagesListResponse>(`/api/messages?${sp.toString()}`)
}

export function fetchMessageDetail(accountEmail: string, folder: string, uid: number): Promise<MessageDetail> {
  const sp = new URLSearchParams({folder})
  return apiFetch<MessageDetail>(`/api/accounts/${encodeURIComponent(accountEmail)}/messages/${uid}?${sp.toString()}`)
}

export function triggerAccountSync(accountEmail: string, folder: string): Promise<{syncedAt: number}> {
  return apiFetch<{syncedAt: number}>(`/api/accounts/${encodeURIComponent(accountEmail)}/sync`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({folder}),
  })
}

export function mutateAccountMessages(accountEmail: string, input: MutateMessageInput): Promise<{updated: number}> {
  return apiFetch<{updated: number}>(`/api/accounts/${encodeURIComponent(accountEmail)}/mutate`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  })
}

export function sendOutboundMail(input: SendMailInput): Promise<{messageId: string}> {
  return apiFetch<{messageId: string}>('/api/send', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(input),
  })
}

export function buildAttachmentDownloadUrl(accountEmail: string, folder: string, uid: number, index: number): string {
  const sp = new URLSearchParams({
    folder,
    ...(activeDevUserOverride ? {devUser: activeDevUserOverride} : {}),
  })
  return `/api/accounts/${encodeURIComponent(accountEmail)}/messages/${uid}/attachments/${index}?${sp.toString()}`
}
