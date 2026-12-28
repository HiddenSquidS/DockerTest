import { z } from 'zod'
import * as attention from '@/features/attention/handlers'
import * as crew from '@/features/event-crew/handlers'
import * as gear from '@/features/event-gear/handlers'
import * as events from '@/features/events/handlers'
import * as inventory from '@/features/inventory/handlers'
import * as me from '@/features/me/handlers'
import * as people from '@/features/people/handlers'
import * as settings from '@/features/settings/handlers'
import type { ActionResult } from '@/lib/action'
import { fromJson, toJson } from '@/lib/json'
import { BUILD_HEADER, KEY_HEADER } from '@/lib/send-action'

type Handler = (input: unknown, key: string) => Promise<ActionResult<unknown>>
const areas = new Map<string, object>(Object.entries({ attention, 'event-crew': crew, 'event-gear': gear, events, inventory, me, people, settings }))

/**
 * Every action of the app arrives here, see send-action.ts. The key must be there: it also keeps other sites out,
 * because a browser does not send a header of this kind to us from another address without asking us first.
 */
export async function POST(request: Request, { params }: { params: Promise<{ area: string; name: string }> }) {
  const { area, name } = await params
  const handler = Object.entries(areas.get(area) ?? {}).find(([known]) => known === name)?.[1] as Handler | undefined
  const key = z.uuid().safeParse(request.headers.get(KEY_HEADER))
  if (!key.success) return new Response(null, { status: 400 })
  const sameBuild = request.headers.get(BUILD_HEADER) === process.env.BUILD

  let result: ActionResult<unknown>
  if (!handler) result = { ok: false, error: 'app_updated' }
  else {
    result = await handler(await request.text().then(fromJson).catch(() => null), key.data)
    if (!result.ok && result.error === 'invalid' && !sameBuild) result = { ok: false, error: 'app_updated' }
  }
  return new Response(toJson(result), { headers: { 'content-type': 'application/json' } })
}
