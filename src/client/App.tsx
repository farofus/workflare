import {useMemo} from 'react'

import {useQueryClient} from '@tanstack/react-query'
import {RouterProvider} from '@tanstack/react-router'

import {I18nProvider} from '@/client/i18n'
import {createWorkflareRouter} from '@/client/router'

export function App() {
  const queryClient = useQueryClient()
  const router = useMemo(() => createWorkflareRouter(queryClient), [queryClient])

  return (
    <I18nProvider>
      <RouterProvider router={router} />
    </I18nProvider>
  )
}
