import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react'
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import Link from '@/components/link'
import { Button, ButtonLink } from '@/components/ui/button'
import { Empty, Tag } from '@/components/ui/feedback'
import { Input } from '@/components/ui/form'
import { PageHeader } from '@/components/ui/page'
import { EventList } from '@/features/events/event-list'
import { readFilter, shiftMonth, type EventsFilter } from '@/features/events/filter'
import { MonthView } from '@/features/events/month-view'
import { eventsBetween, listEvents, newEventDefaults } from '@/features/events/queries'
import { cn } from '@/lib/cn'
import type { Member } from '@/lib/permissions'
import { managerPage } from '@/lib/session'
import { toInstant, toLocal } from '@/lib/time'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('events'))('title') }
}

const views = ['upcoming', 'past', 'month'] as const
const hrefOf = (filter: EventsFilter, change: Partial<EventsFilter> = {}) => {
  const f = { ...filter, page: 1, ...change }
  const query = new URLSearchParams()
  if (f.view !== 'upcoming') query.set('view', f.view)
  if (f.view === 'month' && f.month) query.set('month', f.month)
  if (f.search) query.set('q', f.search)
  if (f.cancelled) query.set('cancelled', '1')
  if (f.page > 1) query.set('page', String(f.page))
  return `/events${query.size ? `?${query}` : ''}`
}

export default async function EventsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await managerPage()
  const filter = readFilter(await searchParams)
  const t = await getTranslations('events')
  return (
    <>
      <PageHeader title={t('title')} actions={<ButtonLink href="/events/new"><Plus aria-hidden />{t('new')}</ButtonLink>} />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <nav aria-label={t('views.label')} className="flex w-full overflow-hidden rounded-control border border-congo sm:w-auto">
          {views.map((view) => (
            <Link key={view} href={hrefOf(filter, { view })} aria-current={filter.view === view ? 'page' : undefined} className={cn('grid min-h-11 flex-1 place-items-center px-4 font-semibold sm:px-5', filter.view === view ? 'bg-congo text-white' : 'bg-paper text-congo hover:bg-congo-pale')}>
              {t(`views.${view}`)}
            </Link>
          ))}
        </nav>
        <form role="search" className="flex w-full gap-2 sm:w-auto">
          {filter.view !== 'upcoming' && <input type="hidden" name="view" value={filter.view} />}
          {filter.view === 'month' && filter.month && <input type="hidden" name="month" value={filter.month} />}
          {filter.cancelled && <input type="hidden" name="cancelled" value="1" />}
          <Input type="search" name="q" defaultValue={filter.search} aria-label={t('search.label')} placeholder={t('search.label')} className="sm:w-72" />
          <Button type="submit" variant="secondary" className="px-3" aria-label={t('search.submit')}><Search aria-hidden /></Button>
        </form>
      </div>
      {filter.view === 'month' ? <Month member={member} filter={filter} /> : <List member={member} filter={filter} view={filter.view} />}
      <p className="mt-4">
        <Link href={hrefOf(filter, { cancelled: !filter.cancelled })} className="inline-flex min-h-11 items-center font-medium text-congo hover:underline">
          {t(filter.cancelled ? 'search.hideCancelled' : 'search.showCancelled')}
        </Link>
      </p>
    </>
  )
}

async function List({ member, filter, view }: { member: Member; filter: EventsFilter; view: 'upcoming' | 'past' }) {
  const t = await getTranslations('events')
  const { events, more } = await listEvents(member, { ...filter, view })
  const cancelled = !events.length && filter.search && !filter.cancelled ? (await listEvents(member, { ...filter, view, cancelled: true })).events.length : 0
  if (!events.length && filter.page === 1)
    return filter.search ? (
      <Empty title={t('list.noMatch', { search: filter.search })} action={<ButtonLink variant="secondary" href={hrefOf(filter, { search: '' })}>{t('search.clear')}</ButtonLink>}>
        {cancelled ? <CancelledMatches count={cancelled} filter={filter} /> : t('list.noMatchText')}
      </Empty>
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
      <Link href={hrefOf(filter, { cancelled: true })} className="inline-flex min-h-11 items-center font-medium text-congo hover:underline">{t('showMatches', { count })}</Link>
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
      <div className="mb-3 flex items-center gap-1">
        <h2 className="mr-auto">{name}</h2>
        {month !== today.slice(0, 7) && <ButtonLink variant="quiet" size="small" href={hrefOf(filter, { month: undefined })}>{t('month.today')}</ButtonLink>}
        <ButtonLink variant="secondary" size="small" className="px-2.5" href={hrefOf(filter, { month: shiftMonth(month, -1) })} aria-label={t('month.previous')}><ChevronLeft aria-hidden /></ButtonLink>
        <ButtonLink variant="secondary" size="small" className="px-2.5" href={hrefOf(filter, { month: shiftMonth(month, 1) })} aria-label={t('month.next')}><ChevronRight aria-hidden /></ButtonLink>
      </div>
      <div className="overflow-hidden rounded-panel bg-paper">
        <MonthView
          month={month}
          today={today}
          label={t('month.calendar', { month: name })}
          events={events.map((e) => {
            const look = e.mark ?? e.status
            return { id: e.id, name: e.name, place: e.place, look, statusText: status(look), start: toLocal(e.starts_at, e.time_zone), end: toLocal(e.ends_at, e.time_zone) }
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
          <h2 className="mb-2 text-xl">{t('month.listTitle', { month: name })}</h2>
          <EventList events={inMonth} headings={false} />
        </div>
      )}
    </>
  )
}
