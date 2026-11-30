import {Calendar, CheckCircle2, Users} from 'lucide-react'

import {Badge} from '@/client/components/ui/Badge'
import type {AccessibleAccountSummary} from '@/shared/config'

interface UpcomingModuleViewProps {
  module: 'contacts' | 'calendar'
  accounts: AccessibleAccountSummary[]
}

export function UpcomingModuleView({module, accounts}: UpcomingModuleViewProps) {
  const isContacts = module === 'contacts'
  const Icon = isContacts ? Users : Calendar
  const davAccounts = accounts.filter(a => a.hasDav)

  return (
    <main className="bg-background flex flex-1 items-center justify-center p-8">
      <div className="border-border bg-card w-full max-w-lg space-y-5 rounded-2xl border p-6 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="bg-primary/15 text-primary flex size-10 items-center justify-center rounded-xl">
            <Icon className="size-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold">{isContacts ? 'CardDAV Contacts' : 'CalDAV Calendar'}</h2>
              <Badge variant="default">{isContacts ? 'Phase 2' : 'Phase 3'}</Badge>
            </div>
            <p className="text-muted-foreground text-xs">
              Two-way WebDAV synchronization over <code className="font-mono">cdav.migadu.com</code>
            </p>
          </div>
        </div>

        <p className="text-muted-foreground text-xs leading-relaxed">
          {isContacts
            ? 'Your AccountDO instances and WORKFLARE_CONFIG DAV endpoints are already wired for CardDAV address books — keeping personal and shared N:N contacts synchronized across Workflare, iOS, macOS, and Android.'
            : 'Your AccountDO instances and WORKFLARE_CONFIG DAV endpoints are already wired for CalDAV schedules — supporting shared N:N calendars, recurring VEVENTs, and inline .ics invitation RSVPs.'}
        </p>

        <div className="border-border bg-background/60 space-y-2 rounded-xl border p-3.5">
          <div className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">
            DAV-Enabled Accounts ({davAccounts.length}/{accounts.length})
          </div>
          {accounts.map(acc => (
            <div key={acc.email} className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-2">
                <span className="size-2 rounded-full" style={{backgroundColor: acc.color}} />
                <span>{acc.email}</span>
              </span>
              {acc.hasDav ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500">
                  <CheckCircle2 className="size-3.5" />
                  DAV configured
                </span>
              ) : (
                <span className="text-muted-foreground text-[11px]">No DAV URL</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </main>
  )
}
