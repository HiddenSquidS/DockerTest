import { CircleCheck, CircleDashed, CircleX, GitFork, Users } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { Panel } from '@/components/ui/page'
import { OverlapList } from '@/features/event-crew/overlap-list'
import { ClashList } from '@/features/event-gear/clash-text'
import { groupClashes, stopsConfirming } from '@/features/event-gear/groups'
import type { EventPage } from './queries'
import { ConfirmEvent, type EventRef } from './status-actions'

/** While an event is tentative: what stands in the way of confirming it, what to keep in mind, and the step itself. */
export function Planning({ event, eventRef }: { event: EventPage; eventRef: EventRef }) {
  const t = useTranslations('events.planning')
  const clashes = groupClashes(event.clashes)
  const stops = clashes.filter(stopsConfirming)
  const wanted = clashes.filter((c) => !stopsConfirming(c))
  const about = { id: event.id, timeZone: event.time_zone, confirmed: false }
  const empty = event.pieces === 0 && event.shifts.length === 0
  const state = stops.length ? 'blocked' : empty ? 'empty' : 'ready'
  const look = {
    blocked: { icon: <CircleX className="text-stop-ink" />, text: t('blockedText', { count: new Set(stops.map((c) => c.itemName)).size }) },
    empty: { icon: <CircleDashed className="text-blue" />, text: t('emptyText') },
    ready: { icon: <CircleCheck className="text-go-ink" />, text: t('readyText') },
  }[state]
  const list = (icon: ReactNode, title: string, children: ReactNode, text?: string) => (
    <div className="mt-5 border-t border-line pt-4">
      <h3 className="flex items-center gap-2 [&_svg]:size-5">{icon}{title}</h3>
      {text && <p className="text-soft">{text}</p>}
      {children}
    </div>
  )
  return (
    <Panel aria-label={t(state)}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 gap-3">
          <span aria-hidden className="mt-0.5 shrink-0 [&_svg]:size-7">{look.icon}</span>
          <div>
            <h2>{t(state)}</h2>
            <p className="mt-0.5 max-w-prose text-soft">{look.text}</p>
          </div>
        </div>
        <ConfirmEvent event={eventRef} blocked={state === 'blocked'} />
      </div>
      {stops.length > 0 && <ClashList clashes={stops} event={about} className="mt-4 border-t border-line" />}
      {event.overlaps.length > 0 && list(<Users aria-hidden />, t('overlaps'), <OverlapList overlaps={event.overlaps} />)}
      {wanted.length > 0 && list(<GitFork aria-hidden />, t('wanted'), <ClashList clashes={wanted} event={about} />, t('wantedText'))}
    </Panel>
  )
}
