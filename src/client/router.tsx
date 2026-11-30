import type {QueryClient} from '@tanstack/react-query'
import {createRoute, createRootRouteWithContext, createRouter, Navigate, redirect, stripSearchParams, type RouterHistory} from '@tanstack/react-router'

import {WorkspaceShell} from '@/client/components/layout/WorkspaceShell'
import {DEFAULT_MAIL_SEARCH, DEFAULT_MODULE_SEARCH, MailSearchSchema, ModuleSearchSchema} from '@/client/lib/route-schemas'
import {CalendarRouteView, ContactsRouteView} from '@/client/routes/DavModuleRouteView'
import {MailRouteView} from '@/client/routes/MailRouteView'

export interface RouterContext {
  queryClient: QueryClient
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: WorkspaceShell,
})

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({to: '/mail'})
  },
})

const mailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/mail',
  validateSearch: MailSearchSchema,
  search: {
    middlewares: [stripSearchParams(DEFAULT_MAIL_SEARCH)],
  },
  component: MailRouteView,
})

const contactsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/contacts',
  validateSearch: ModuleSearchSchema,
  search: {
    middlewares: [stripSearchParams(DEFAULT_MODULE_SEARCH)],
  },
  component: ContactsRouteView,
})

const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/calendar',
  validateSearch: ModuleSearchSchema,
  search: {
    middlewares: [stripSearchParams(DEFAULT_MODULE_SEARCH)],
  },
  component: CalendarRouteView,
})

const routeTree = rootRoute.addChildren([indexRoute, mailRoute, contactsRoute, calendarRoute])

export function createWorkflareRouter(queryClient: QueryClient, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context: {queryClient},
    ...(history ? {history} : {}),
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    defaultNotFoundComponent: () => <Navigate to="/mail" replace />,
  })
}

export type WorkflareRouter = ReturnType<typeof createWorkflareRouter>

declare module '@tanstack/react-router' {
  interface Register {
    router: WorkflareRouter
  }
}
