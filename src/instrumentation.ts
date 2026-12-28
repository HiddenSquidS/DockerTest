import type { Instrumentation } from 'next'
import { errorFields, log } from '@/lib/log'

/** Pages and route handlers that crash, for the error log. The address is left out: it can hold an invitation or a search. */
export const onRequestError: Instrumentation.onRequestError = (error, _request, { routePath }) => {
  log.error({ route: routePath, ...errorFields(error) }, 'request failed')
}
