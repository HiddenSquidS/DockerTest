import { MapPin } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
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
    return <Empty title={t('home.nothingPlanned')} action={<ButtonLink href="/events/new">{t('home.plan')}</ButtonLink>}>{t('home.nothingPlannedText')}</Empty>

  const nearDay = (e: NextEvent) => {
    if (e.gearStillOut) return null
    if (e.startsAt <= now && e.endsAt > now) return t('home.now')
    const day = toLocal(e.startsAt, e.timeZone).slice(0, 10)
    if (day === toLocal(now, e.timeZone).slice(0, 10)) return t('home.today')
    if (day === toLocal(new Date(now.getTime() + 86_400_000), e.timeZone).slice(0, 10)) return t('home.tomorrow')
    return null
  }
  return (
    <Panel aria-labelledby="next-title">
      <SectionHeader title={<span id="next-title">{t('home.next')}</span>} actions={<ButtonLink href="/events" size="small" variant="quiet" className="-mr-3">{t('home.all')}</ButtonLink>} />
      <ZoneNote timeZone={timeZone} at={now} />
      <ul>
        {events.map((e) => {
          const near = nearDay(e)
          return (
            <li key={e.id} className="grid gap-x-6 gap-y-2 border-t border-line py-4 last:pb-0 sm:grid-cols-[12rem_minmax(0,1fr)] lg:grid-cols-[12rem_minmax(0,1fr)_16rem]">
              <div className="num font-condensed text-lg leading-tight">
                <p className="text-xl leading-tight font-semibold text-balance">{formatRange(e.startsAt, e.endsAt, e.timeZone)}</p>
                {near && <p className="text-soft">{near}</p>}
                {e.timeZone !== timeZone && <p className="text-soft">{e.timeZone.replaceAll('_', ' ')}</p>}
              </div>
              <div className="min-w-0">
                <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link href={`/events/${e.id}`} className="min-w-0 break-words text-congo hover:underline">{e.name}</Link>
                  <Tag look={e.gearStillOut ? 'wait' : e.status} className="font-sans">{common(e.gearStillOut ? 'gearStillOut' : e.status)}</Tag>
                </h3>
                <p className="mt-1 flex items-start gap-1.5 text-soft"><MapPin aria-hidden className="mt-1 size-4 shrink-0" /><span className="min-w-0 break-words">{e.place}</span></p>
              </div>
              <div className="sm:col-start-2 lg:col-start-3">
                {!e.gearStillOut && (e.shifts ? <CrewStrip counts={e.crew} t={t} /> : <p className="text-soft">{t('home.noShifts')}</p>)}
              </div>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}
