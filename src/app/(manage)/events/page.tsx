import { Plus } from 'lucide-react'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import Link from '@/components/link'
import { ButtonLink } from '@/components/ui/button'
import { Empty, Tag } from '@/components/ui/feedback'
import { PageHeader } from '@/components/ui/page'
import { EventList } from '@/features/events/event-list'
import { eventsHref as hrefOf, readFilter, shiftMonth, type EventsFilter } from '@/features/events/filter'
import { EventSearch, FilterScope, Months, ShowCancelled, TeamFilter, Views } from '@/features/events/filter-bar'
import { MonthView } from '@/features/events/month-view'
import { NoTeam } from '@/features/events/no-team'
import { eventsBetween, eventTeamChoices, lastPage, listEvents, newEventDefaults } from '@/features/events/queries'
import type { Team } from '@/features/teams/queries'
import type { Member } from '@/lib/permissions'
import { managerPage } from '@/lib/session'
import { toInstant, toLocal } from '@/lib/time'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('events'))('title') }
}

export default async function EventsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await managerPage()
  const t = await getTranslations('events')
  if (member.onlyTeams?.length === 0) return <><PageHeader title={t('title')} /><NoTeam /></>
  const asked = readFilter(await searchParams)
  const teams = await eventTeamChoices(member)
  const team = teams.length > 1 ? teams.find((one) => one.id === asked.team) : undefined
  const filter = { ...asked, team: team?.id ?? '' }
  return (
    <FilterScope filter={filter}>
      <PageHeader title={t('title')} actions={<ButtonLink href="/events/new"><Plus aria-hidden />{t('new')}</ButtonLink>} />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <Views />
        <div className="flex w-full flex-wrap gap-2 sm:w-auto print:hidden">
          {teams.length > 1 && <TeamFilter teams={teams} />}
          <EventSearch />
        </div>
      </div>
      {filter.view === 'month' ? <Month member={member} filter={filter} /> : <List member={member} filter={filter} team={team} view={filter.view} />}
      <p className="mt-4">
        <ShowCancelled />
      </p>
    </FilterScope>
  )
}

async function List({ member, filter, team, view }: { member: Member; filter: EventsFilter; team?: Team; view: 'upcoming' | 'past' }) {
  const t = await getTranslations('events')
  const { events, more } = await listEvents(member, { ...filter, view })
  if (!events.length && filter.page > 1) redirect(hrefOf(filter, { page: await lastPage(member, { ...filter, view }) })) // from an old link
  const cancelled = !events.length && filter.search && !filter.cancelled ? (await listEvents(member, { ...filter, view, cancelled: true })).events.length : 0
  if (!events.length)
    return filter.search ? (
      <Empty title={t('list.noMatch', { search: filter.search })} action={<ButtonLink variant="secondary" href={hrefOf(filter, { search: '' })}>{t('search.clear')}</ButtonLink>}>
        {cancelled ? <CancelledMatches count={cancelled} filter={filter} /> : t('list.noMatchText')}
      </Empty>
    ) : team ? (
      <Empty title={t(`list.${view}TeamEmpty`, { team: team.name })} action={<ButtonLink variant="secondary" href={hrefOf(filter, { team: '' })}>{t('search.allTeams')}</ButtonLink>} />
    ) : (
      <Empty title={t(`list.${view}Empty`)} action={view === 'upcoming' && <ButtonLink href="/events/new"><Plus aria-hidden />{t('new')}</ButtonLink>}>{t(`list.${view}EmptyText`)}</Empty>
    )
  return (
    <>
      <EventList events={events} />
      {(more || filter.page > 1) && (
        <div className="mt-4 flex gap-2">
          {filter.page > 1 && <ButtonLink variant="secondary" href={hrefOf(filter, { page: filter.page - 1 })}>{t('list.newer')}</ButtonLink>}
          {more && <ButtonLink variant="secondary" href={hrefOf(filter, { page: filter.page + 1 })}>{t('list.more')}</ButtonLink>}
        </div>
      )}
    </>
  )
}

/** A search that finds only cancelled events, which are hidden unless requested. */
async function CancelledMatches({ count, filter }: { count: number; filter: EventsFilter }) {
  const t = await getTranslations('events.search')
  return (
    <>
      {t('cancelledMatches', { count })}{' '}
      <Link href={hrefOf(filter, { cancelled: true })} className="inline-flex tap items-center font-medium text-blue hover:underline">{t('showMatches', { count })}</Link>
    </>
  )
}

const DAY = 86_400_000

async function Month({ member, filter }: { member: Member; filter: EventsFilter }) {
  const t = await getTranslations('events')
  const status = await getTranslations('common.status')
  const { timeZone } = await newEventDefaults(member)
  const today = toLocal(new Date(), timeZone).slice(0, 10)
  const month = filter.month ?? today.slice(0, 7)
  const first = toInstant(`${month}-01T00:00`, timeZone, 'earlier')
  const last = toInstant(`${shiftMonth(month, 1)}-01T00:00`, timeZone, 'earlier')
  // The grid also shows the days around the month; an event's own zone can differ from ours by some hours.
  const events = await eventsBetween(member, new Date(first.getTime() - 7 * DAY), new Date(last.getTime() + 7 * DAY), filter)
  const inMonth = events.filter((e) => e.starts_at < last && e.ends_at > first)
  const cancelled = !inMonth.length && filter.search && !filter.cancelled ? (await eventsBetween(member, first, last, { ...filter, cancelled: true })).length : 0
  const name = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00Z`))
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-1">
        <h2 className="min-w-[min(7rem,100%)] flex-1">{name}</h2>
        <div className="flex gap-1"><Months thisMonth={today.slice(0, 7)} /></div>
      </div>
      <div className="overflow-hidden rounded-panel border border-line bg-paper">
        <MonthView
          month={month}
          today={today}
          label={t('month.calendar', { month: name })}
          events={events.map((e) => {
            const look = e.mark ?? e.status
            return { id: e.id, name: e.name, place: e.place, look, statusText: status(look), timeZone: e.time_zone, at: e.starts_at, start: toLocal(e.starts_at, e.time_zone), end: toLocal(e.ends_at, e.time_zone) }
          })}
        />
      </div>
      <p className="mt-3 flex flex-wrap gap-2"><Tag look="confirmed">{t('month.confirmed')}</Tag><Tag look="tentative">{t('month.tentative')}</Tag>{(['gearStillOut', 'calledOff'] as const).map((mark) => events.some((e) => e.mark === mark) && <Tag key={mark} look={mark}>{status(mark)}</Tag>)}{filter.cancelled && <Tag look="cancelled">{t('month.cancelled')}</Tag>}</p>
      {inMonth.length === 0 ? (
        <div className="mt-4 text-soft">
          <p>{filter.search ? t('month.noMatch', { search: filter.search, month: name }) : t('month.empty', { month: name })}</p>
          {cancelled > 0 && <p><CancelledMatches count={cancelled} filter={filter} /></p>}
        </div>
      ) : (
        <div className="mt-6 sm:hidden">
          <h2 className="mb-2">{t('month.listTitle', { month: name })}</h2>
          <EventList events={inMonth} headings={false} />
        </div>
      )}
    </>
  )
}
