'use client'
import { Mail, Phone } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import Link from '@/components/link'
import { Button, ButtonLink } from '@/components/ui/button'
import { Empty, Tag } from '@/components/ui/feedback'
import { Checkbox, SearchInput, Select } from '@/components/ui/form'
import { Panel } from '@/components/ui/page'
import { useFilter } from '@/components/use-filter'
import type { Team } from '@/features/teams/queries'
import { TeamTags } from '@/features/teams/team-fields'
import { cn } from '@/lib/cn'
import { formatPhone } from '@/lib/phone'
import { LoginTag } from './login-tag'
import type { PersonRow } from './queries'
import { matches } from './search'

/** `limited`: the reader sees only the people of these teams. */
export function PeopleList({ people, teams, me, limited }: { people: PersonRow[]; teams: Team[]; me: string; limited: boolean }) {
  const t = useTranslations('people')
  const common = useTranslations('common')
  // In the address, so that the search is still there when coming back from a person.
  const params = useSearchParams()
  const { shown: filter, choose } = useFilter({ q: params.get('q') ?? '', inactive: params.get('inactive') ?? '', team: params.get('team') ?? '' }, async (next) => {
    // A moment later, when Next.js listens: it would not learn of an address that changes while the page is just starting.
    await new Promise((resolve) => setTimeout(resolve))
    const query = new URLSearchParams(Object.entries(next).filter(([, value]) => value))
    window.history.replaceState(null, '', query.size ? `?${query}` : window.location.pathname)
  })

  const team = teams.find((one) => one.id === filter.team) // an old address may name one that has gone
  const inTeam = team ? people.filter((p) => p.teams.some((one) => one.id === team.id)) : people
  const inactive = inTeam.filter((p) => p.inactive).length
  const shown = inTeam.filter((p) => (filter.inactive || !p.inactive) && matches(p, filter.q))
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 print:hidden">
        <SearchInput aria-label={t('search')} placeholder={t('search')} value={filter.q} autoFocus={filter.q !== ''} onChange={(e) => choose({ q: e.target.value })} className="sm:max-w-sm" />
        {teams.length > (limited ? 1 : 0) && (
          <Select aria-label={t('team')} value={team?.id ?? ''} onChange={(e) => choose({ team: e.target.value })} className="max-sm:mt-1 sm:w-56">
            <option value="">{t('allTeams')}</option>
            {teams.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
          </Select>
        )}
        {inactive > 0 && <Checkbox label={t('showInactive', { count: inactive })} checked={filter.inactive !== ''} onChange={(e) => choose({ inactive: e.target.checked ? '1' : '' })} />}
        <p className="sr-only" role="status">{t('count', { count: shown.length })}</p>
      </div>

      {shown.length > 0 ? (
        <Panel className="p-0 sm:p-0">
          <ul className="divide-y divide-line">
            {shown.map((p) => (
              <li key={p.id} className="relative flex flex-wrap items-center gap-x-4 px-4 py-3 hover:bg-floor sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:px-6 xl:grid-cols-[minmax(0,2fr)_11rem_12rem_minmax(0,2fr)]">
                <div className="min-w-[min(8rem,100%)] flex-1">
                  <Link href={`/people/${p.id}`} className={cn('font-medium wrap-anywhere after:absolute after:inset-0', p.inactive && 'text-soft')}>{p.name}</Link>
                  <p className="text-sm text-soft">{common(`role.${p.role}`)}{p.id === me && ` (${t('you')})`}</p>
                  {p.teams.length > 0 && <div className="mt-1.5"><TeamTags teams={p.teams} /></div>}
                </div>
                <div className="self-start pt-1 xl:self-center xl:pt-0">{p.inactive ? <Tag>{t('inactive')}</Tag> : <LoginTag login={p.login} />}</div>
                <div className="col-span-2 flex w-full min-w-0 flex-wrap gap-x-5 xl:contents">
                  {p.phone ? <Contact href={`tel:${p.phone}`} icon={<Phone aria-hidden />} className="shrink-0">{formatPhone(p.phone)}</Contact> : <span className="hidden xl:block" />}
                  {p.email && <Contact href={`mailto:${p.email}`} icon={<Mail aria-hidden />}>{p.email}</Contact>}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <Empty
          title={!filter.q ? t('noMatch.team', { team: team?.name ?? '' }) : team ? t('noMatch.titleInTeam', { query: filter.q, team: team.name }) : t('noMatch.title', { query: filter.q })}
          action={<Button variant="secondary" onClick={() => choose({ q: '', team: '' })}>{t(team ? 'noMatch.showAll' : 'noMatch.clear')}</Button>}
        >
          {filter.q && t('noMatch.text')}
        </Empty>
      )}
      {!limited && people.length === 1 && (
        <div className="mt-4"><Empty title={t('nobody.title')} action={<ButtonLink href="/people/new">{t('add')}</ButtonLink>}>{t('nobody.text')}</Empty></div>
      )}
    </>
  )
}

/** Above the link that fills the row, so that calling does not open the person. */
const Contact = ({ href, icon, className, children }: { href: string; icon: ReactNode; className?: string; children: string }) => (
  <a href={href} className={cn('relative inline-flex max-w-full min-w-0 items-center gap-1.5 justify-self-start text-blue hover:underline pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0', className)}>
    {icon}
    <span className="min-w-0 wrap-anywhere">{children}</span>
  </a>
)
