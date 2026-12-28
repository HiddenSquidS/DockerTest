import { myEvents } from '@/features/me/queries'
import { currentMember } from '@/lib/session'

/** The copy that phones keep for offline reading. The service worker erases it when this answers 401. */
export async function GET() {
  const member = await currentMember()
  if (!member) return new Response(null, { status: 401 })
  return Response.json(await myEvents(member), { headers: { 'cache-control': 'no-store' } })
}
