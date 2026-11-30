import {useEffect, useState} from 'react'

import {useQueryClient} from '@tanstack/react-query'

import {getDevUserOverride} from '@/client/lib/api'
import type {AccessibleAccountSummary} from '@/shared/config'
import type {RealtimeEvent} from '@/shared/types'

export function useRealtimeMailboxes(accounts: AccessibleAccountSummary[], currentUserEmail?: string): {connectedCount: number} {
  const queryClient = useQueryClient()
  const [connectedCount, setConnectedCount] = useState(0)

  const accountKeys = accounts.map(a => a.email).join(',')
  const devOverride = getDevUserOverride()

  useEffect(() => {
    if (!accountKeys) {
      return
    }

    const emails = accountKeys.split(',').filter(Boolean)
    const sockets: WebSocket[] = []
    const openSet = new Set<string>()

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'

    for (const email of emails) {
      const sp = new URLSearchParams()
      if (devOverride) {
        sp.set('devUser', devOverride)
      }
      const qs = sp.toString() ? `?${sp.toString()}` : ''
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/accounts/${encodeURIComponent(email)}${qs}`)

      ws.addEventListener('open', () => {
        openSet.add(email)
        setConnectedCount(openSet.size)
      })

      ws.addEventListener('close', () => {
        openSet.delete(email)
        setConnectedCount(openSet.size)
      })

      ws.addEventListener('message', ev => {
        try {
          const parsed = JSON.parse(String(ev.data)) as RealtimeEvent
          if (parsed.type === 'mailbox_synced' || parsed.type === 'messages_mutated' || parsed.type === 'message_sent') {
            void queryClient.invalidateQueries({queryKey: ['messages']})
            void queryClient.invalidateQueries({queryKey: ['folders', parsed.accountEmail]})
          } else if (parsed.type === 'contacts_updated') {
            void queryClient.invalidateQueries({queryKey: ['contacts']})
          } else if (parsed.type === 'calendar_updated') {
            void queryClient.invalidateQueries({queryKey: ['calendar-events']})
          }
        } catch {
          // Ignore malformed WS payloads
        }
      })

      sockets.push(ws)
    }

    return () => {
      for (const ws of sockets) {
        ws.close()
      }
    }
  }, [accountKeys, currentUserEmail, devOverride, queryClient])

  return {connectedCount: accountKeys ? connectedCount : 0}
}
