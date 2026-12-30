'use client'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react'
import Link from '@/components/link'
import { Loading } from '@/components/loading'
import { ButtonLink } from '@/components/ui/button'
import { SearchInput, Select } from '@/components/ui/form'
import { useFilter } from '@/components/use-filter'
import { useTypedSearch } from '@/components/use-typed-search'
import { cn } from '@/lib/cn'
import { cleanText } from '@/lib/text'
import type { Team } from '@/features/teams/queries'
import { eventsHref, shiftMonth, type EventsFilter } from './filter'

const Context = createContext<{ shown: EventsFilter; choose: (change: Partial<EventsFilter>, how?: 'push' | 'replace') => void } | null>(null)
const useShown = () => useContext(Context)!

/** Around the events page. What is chosen inside adds up, also before the page for the first choice has come. */
export function FilterScope({ filter, children }: { filter: EventsFilter; children: ReactNode }) {
  const router = useRouter()
  const { shown, choose, opening } = useFilter(filter, (next, how) => router[how](eventsHref(next)))
  return (
    <Context value={{ shown, choose: (change, how) => choose({ page: 1, ...change }, how) }}>
      {children}
      {opening && <Loading />}
    </Context>
  )
}

/** Props of a link that makes this choice */
function useChoice() {
  const { shown, choose } = useShown()
  return (change: Partial<EventsFilter>): Pick<ComponentProps<typeof Link>, 'href' | 'onNavigate'> => ({
    href: eventsHref(shown, change),
    onNavigate: (e) => { e.preventDefault(); choose(change) },
  })
}

export function Views() {
  const t = useTranslations('events.views')
  const { shown } = useShown()
  const choice = useChoice()
  return (
    <nav aria-label={t('label')} className="flex w-full flex-wrap gap-1 rounded-control bg-floor p-1 sm:w-auto">
      {(['upcoming', 'past', 'month'] as const).map((view) => (
        <Link key={view} {...choice({ view })} aria-current={shown.view === view ? 'page' : undefined} className={cn('flex min-h-8 flex-1 items-center justify-center rounded-input border border-transparent px-[min(1rem,5vw)] text-sm font-medium text-soft hover:text-ink pointer-coarse:min-h-11', shown.view === view && 'border-line bg-paper text-ink shadow-button')}>
          {t(view)}
        </Link>
      ))}
    </nav>
  )
}

export function EventSearch() {
  const t = useTranslations('events.search')
  const { shown, choose } = useShown()
  const { text, type, stop } = useTypedSearch(shown.search, (search) => choose({ search }, 'replace'))
  return (
    <form role="search" className="w-full sm:w-72" onSubmit={(e) => { e.preventDefault(); stop(); choose({ search: cleanText(text) }, 'replace') }}>
      {/* For a form that is sent before the page's scripts run */}
      {shown.view !== 'upcoming' && <input type="hidden" name="view" value={shown.view} />}
      {shown.view === 'month' && shown.month && <input type="hidden" name="month" value={shown.month} />}
      {shown.cancelled && <input type="hidden" name="cancelled" value="1" />}
      {shown.team && <input type="hidden" name="team" value={shown.team} />}
      <SearchInput name="q" maxLength={100} value={text} onChange={(e) => type(e.target.value)} aria-label={t('label')} placeholder={t('label')} />
    </form>
  )
}

export function TeamFilter({ teams }: { teams: Team[] }) {
  const t = useTranslations('events.search')
  const { shown, choose } = useShown()
  return (
    <Select aria-label={t('team')} className="sm:w-48" value={shown.team} onChange={(e) => choose({ team: e.target.value })}>
      <option value="">{t('allTeams')}</option>
      {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
    </Select>
  )
}

export function ShowCancelled() {
  const t = useTranslations('events.search')
  const { shown } = useShown()
  const choice = useChoice()
  return (
    <Link {...choice({ cancelled: !shown.cancelled })} className="inline-flex tap items-center font-medium text-blue hover:underline print:hidden">
      {t(shown.cancelled ? 'hideCancelled' : 'showCancelled')}
    </Link>
  )
}

export function Months({ thisMonth }: { thisMonth: string }) {
  const t = useTranslations('events.month')
  const { shown } = useShown()
  const choice = useChoice()
  const month = shown.month ?? thisMonth
  return (
    <>
      {month !== thisMonth && <ButtonLink variant="secondary" size="small" {...choice({ month: undefined })}>{t('today')}</ButtonLink>}
      <ButtonLink variant="secondary" size="small" className="px-2.5 pointer-coarse:min-w-11" {...choice({ month: shiftMonth(month, -1) })} aria-label={t('previous')}><ChevronLeft aria-hidden /></ButtonLink>
      <ButtonLink variant="secondary" size="small" className="px-2.5 pointer-coarse:min-w-11" {...choice({ month: shiftMonth(month, 1) })} aria-label={t('next')}><ChevronRight aria-hidden /></ButtonLink>
    </>
  )
}
