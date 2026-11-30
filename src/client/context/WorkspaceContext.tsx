import {createContext, useContext} from 'react'

import type {ComposeDraftInit} from '@/client/components/mail/ComposeDialog'
import type {AccessibleAccountSummary} from '@/shared/config'
import type {FolderSummary, SendMailInput, SessionInfo} from '@/shared/types'

export interface WorkspaceContextValue {
  session: SessionInfo
  accounts: AccessibleAccountSummary[]
  writableAccounts: AccessibleAccountSummary[]
  folders: FolderSummary[]
  theme: 'dark' | 'light'
  toggleTheme: () => void
  sidebarCollapsed: boolean
  toggleSidebar: () => void
  openNewCompose: (preferredAccount?: string) => void
  openComposeWithDraft: (draft: ComposeDraftInit) => void
  openCommandPalette: () => void
  sendMail: (input: SendMailInput) => Promise<void>
  isSendingMail: boolean
  syncMailboxes: (account: string, folder: string) => void
  isSyncingMailboxes: boolean
}

export const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined)

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) {
    throw new Error('useWorkspace must be called inside WorkspaceShell')
  }
  return ctx
}
