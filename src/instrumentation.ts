import type { Instrumentation } from 'next'
import { env } from '@/lib/env'
import { errorFields, log } from '@/lib/log'

/** Fail fast at startup when live SMS is enabled without its webhook secret. */
export function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SMS_PROVIDER === 'live') env('SMS_REPORT_SECRET')
}

/** Pages and route handlers that crash, for the error log. The address is left out: it can hold an invitation or a search. */
export const onRequestError: Instrumentation.onRequestError = (error, _request, { routePath }) => {
  log.error({ route: routePath, ...errorFields(error) }, 'request failed')
}
