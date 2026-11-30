import {getRouteApi} from '@tanstack/react-router'

import {CalendarWorkspace} from '@/client/components/calendar/CalendarWorkspace'
import {ContactsWorkspace} from '@/client/components/contacts/ContactsWorkspace'
import {useWorkspace} from '@/client/context/WorkspaceContext'
import {resolveActiveAccount} from '@/client/lib/route-schemas'

const contactsRouteApi = getRouteApi('/contacts')
const calendarRouteApi = getRouteApi('/calendar')

export function ContactsRouteView() {
  const {accounts} = useWorkspace()
  const {account} = contactsRouteApi.useSearch()
  const activeAccount = resolveActiveAccount(accounts, account)

  return <ContactsWorkspace activeAccount={activeAccount} />
}

export function CalendarRouteView() {
  const {accounts} = useWorkspace()
  const {account} = calendarRouteApi.useSearch()
  const activeAccount = resolveActiveAccount(accounts, account)

  return <CalendarWorkspace activeAccount={activeAccount} />
}
