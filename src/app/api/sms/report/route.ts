import { smsProvider } from '@/channels/sms'
import { applyReport } from '@/channels/sms-report'
import { errorFields, log } from '@/lib/log'

export const dynamic = 'force-dynamic'

/** The SMS provider tells here what became of each SMS: many reports in one request, signed as a whole. */
export async function POST(request: Request) {
  if (process.env.SMS_PROVIDER !== 'live') return new Response(null, { status: 404 })
  const reports = smsProvider().readReport(request.headers, await request.text())
  if (!reports) return new Response(null, { status: 401 })
  let failed = false
  for (const report of reports) {
    try {
      await applyReport(report)
    } catch (error) {
      failed = true
      log.error(errorFields(error), 'could not store an SMS report')
    }
  }
  return new Response(null, { status: failed ? 503 : 200 }) // 503: the provider sends them again
}
