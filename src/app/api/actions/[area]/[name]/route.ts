import { z } from 'zod'
import * as attention from '@/features/attention/handlers'
import * as calendar from '@/features/calendar/handlers'
import * as crew from '@/features/event-crew/handlers'
import * as gear from '@/features/event-gear/handlers'
import * as events from '@/features/events/handlers'
import * as google from '@/features/google/handlers'
import * as inventory from '@/features/inventory/handlers'
import * as me from '@/features/me/handlers'
import * as people from '@/features/people/handlers'
import * as settings from '@/features/settings/handlers'
import * as teams from '@/features/teams/handlers'
import type { ActionResult } from '@/lib/action'
import { fromJson, toJson } from '@/lib/json'
import { forOwnPages } from '@/lib/own-pages'
import { BUILD_HEADER, KEY_HEADER } from '@/lib/send-action'

type Handler = (input: unknown, key: string) => Promise<ActionResult<unknown>>
const areas = new Map<string, object>(Object.entries({ attention, calendar, 'event-crew': crew, 'event-gear': gear, events, google, inventory, me, people, settings, teams }))

/** Every action of the app arrives here, see send-action.ts. */
export const POST = forOwnPages(async (request, { params }: { params: Promise<{ area: string; name: string }> }) => {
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
  return new Response(toJson(result), { headers: { 'content-type': 'application/json', [BUILD_HEADER]: process.env.BUILD! } })
})
