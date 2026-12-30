import { MapPin } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import Link from '@/components/link'
import { Empty, Tag } from '@/components/ui/feedback'
import { ZoneNote } from '@/components/zone-note'
import { TeamTags } from '@/features/teams/team-fields'
import { formatRange } from '@/lib/time'
import { CrewStrip } from './crew-strip'
import type { TeamEvent } from './team-queries'

/** The list on "My team". A tap anywhere on a row opens the event; on a desk the crew stands beside it. */
export async function TeamEvents({ events, companyZone, severalTeams }: { events: TeamEvent[]; companyZone: string; severalTeams: boolean }) {
  const t = await getTranslations('crew')
  const status = await getTranslations('common.status')
  if (!events.length) return <Empty title={t('team.none')}>{t('team.noneText')}</Empty>
  return (
    <>
      <ZoneNote timeZone={companyZone} at={events[0]!.startsAt} others={events.some((e) => e.timeZone !== companyZone)} className="mb-3" />
      <ul className="overflow-hidden rounded-panel border border-line bg-paper">
        {events.map((e) => (
          <li key={e.id} className="relative grid gap-x-8 gap-y-3 px-4 py-4 not-first:border-t not-first:border-t-line has-[a:hover]:bg-floor sm:px-5 md:grid-cols-[minmax(0,1fr)_16rem]">
            <div className="min-w-0">
              <p className="num flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-medium md:justify-start">
                <span>{formatRange(e.startsAt, e.endsAt, e.timeZone)}{e.timeZone !== companyZone && <span className="font-normal text-soft"> {e.timeZone.replaceAll('_', ' ')}</span>}</span>
                <Tag look={e.mark ?? e.status}>{status(e.mark ?? e.status)}</Tag>
              </p>
              <h2 className="mt-1 text-lg wrap-anywhere"><Link href={`/team/events/${e.id}`} className="after:absolute after:inset-0">{e.name}</Link></h2>
              <p className="mt-1 flex items-start gap-1.5 text-soft"><MapPin aria-hidden className="mt-1 size-4 shrink-0" /><span className="min-w-0 wrap-anywhere">{e.place}</span></p>
            </div>
            <div className="grid content-start gap-2">
              {!e.mark && (e.shifts ? <div><p className="mb-1 text-sm text-soft">{t('team.crew')}</p><CrewStrip counts={e.crew} t={t} /></div> : <p className="text-soft">{t('home.noShifts')}</p>)}
              {severalTeams && <TeamTags teams={e.teams} />}
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
