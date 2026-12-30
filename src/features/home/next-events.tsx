import { MapPin, Plus } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { Temporal } from 'temporal-polyfill'
import Link from '@/components/link'
import { ButtonLink } from '@/components/ui/button'
import { Empty, Tag } from '@/components/ui/feedback'
import { Panel, SectionHeader } from '@/components/ui/page'
import { ZoneNote } from '@/components/zone-note'
import { CrewStrip } from '@/features/event-crew/crew-strip'
import type { Member } from '@/lib/permissions'
import { formatRange, toLocal } from '@/lib/time'
import { getNextEvents, type NextEvent } from './queries'

export async function NextEvents({ member, timeZone }: { member: Member; timeZone: string }) {
  const t = await getTranslations('crew')
  const common = await getTranslations('common.status')
  const events = await getNextEvents(member)
  const now = new Date()
  if (!events.length)
    return <Empty title={t('home.nothingPlanned')} action={<ButtonLink href="/events/new"><Plus aria-hidden />{t('home.plan')}</ButtonLink>}>{t('home.nothingPlannedText')}</Empty>

  const nearDay = (e: NextEvent) => {
    if (e.mark) return null
    if (e.status === 'confirmed' && e.startsAt <= now && e.endsAt > now) return t('home.now')
    const day = toLocal(e.startsAt, e.timeZone).slice(0, 10)
    const today = toLocal(now, e.timeZone).slice(0, 10)
    if (day === today) return t('home.today')
    if (day === Temporal.PlainDate.from(today).add({ days: 1 }).toString()) return t('home.tomorrow')
    return null
  }
  return (
    <Panel aria-labelledby="next-title">
      <SectionHeader title={<span id="next-title">{t('home.next')}</span>} actions={<ButtonLink href="/events" size="small" variant="secondary">{t('home.all')}</ButtonLink>} />
      <ZoneNote timeZone={timeZone} at={now} others={events.some((e) => e.timeZone !== timeZone)} className="mb-3" />
      <ul>
        {events.map((e) => {
          const near = nearDay(e)
          return (
            <li key={e.id} className="grid gap-x-6 gap-y-2 border-t border-line py-4 last:pb-0 sm:grid-cols-[12rem_minmax(0,1fr)] lg:grid-cols-[12rem_minmax(0,1fr)_16rem]">
              <div className="num">
                <p className="font-medium text-balance">{formatRange(e.startsAt, e.endsAt, e.timeZone)}</p>
                {near && <p className="text-soft">{near}</p>}
                {e.timeZone !== timeZone && <p className="text-soft">{e.timeZone.replaceAll('_', ' ')}</p>}
              </div>
              <div className="min-w-0">
                <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link href={`/events/${e.id}`} className="tap-text min-w-0 wrap-anywhere text-blue hover:underline">{e.name}</Link>
                  <Tag look={e.mark ?? e.status}>{common(e.mark ?? e.status)}</Tag>
                </h3>
                <p className="mt-1 flex items-start gap-1.5 text-soft"><MapPin aria-hidden className="mt-1 size-4 shrink-0" /><span className="min-w-0 wrap-anywhere">{e.place}</span></p>
              </div>
              <div className="sm:col-start-2 lg:col-start-3">
                {!e.mark && (e.shifts ? <CrewStrip counts={e.crew} t={t} /> : <p className="text-soft">{t('home.noShifts')}</p>)}
              </div>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}
