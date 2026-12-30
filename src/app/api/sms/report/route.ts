import { smsProvider } from '@/channels/sms'
import { applyReport } from '@/channels/sms-report'
import { errorFields, log } from '@/lib/log'

export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 256 * 1024

async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks, total).toString('utf8')
}

/** The SMS provider tells here what became of each SMS: many reports in one request, signed as a whole. */
export async function POST(request: Request) {
  if (process.env.SMS_PROVIDER !== 'live') return new Response(null, { status: 404 })
  const body = await readBody(request)
  if (body === null) return new Response(null, { status: 413 })
  const reports = smsProvider().readReport(request.headers, body)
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
