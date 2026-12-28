'use client'
import { Mail, Phone } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import Link from '@/components/link'
import { Button, ButtonLink } from '@/components/ui/button'
import { Empty, Tag } from '@/components/ui/feedback'
import { Checkbox, Input } from '@/components/ui/form'
import { Panel } from '@/components/ui/page'
import { useFilter } from '@/components/use-filter'
import { cn } from '@/lib/cn'
import { formatPhone } from '@/lib/phone'
import { LoginTag } from './login-tag'
import type { PersonRow } from './queries'
import { matches } from './search'

export function PeopleList({ people, me }: { people: PersonRow[]; me: string }) {
  const t = useTranslations('people')
  const common = useTranslations('common')
  // In the address, so that the search is still there when coming back from a person.
  const params = useSearchParams()
  const { shown: filter, choose } = useFilter({ q: params.get('q') ?? '', inactive: params.get('inactive') ?? '' }, (next) => {
    const query = new URLSearchParams(Object.entries(next).filter(([, value]) => value))
    window.history.replaceState(null, '', query.size ? `?${query}` : window.location.pathname)
  })

  const inactive = people.filter((p) => p.inactive).length
  const shown = people.filter((p) => (filter.inactive || !p.inactive) && matches(p, filter.q))
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1">
        <Input type="search" aria-label={t('search')} placeholder={t('search')} value={filter.q} autoFocus={filter.q !== ''} onChange={(e) => choose({ q: e.target.value })} className="sm:max-w-sm" />
        {inactive > 0 && <Checkbox label={t('showInactive', { count: inactive })} checked={filter.inactive !== ''} onChange={(e) => choose({ inactive: e.target.checked ? '1' : '' })} />}
        <p className="sr-only" role="status">{t('count', { count: shown.length })}</p>
      </div>

      {shown.length > 0 ? (
        <Panel className="p-0 sm:p-0">
          <ul className="divide-y divide-line">
            {shown.map((p) => (
              <li key={p.id} className="relative grid grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-3 hover:bg-floor sm:px-6 lg:grid-cols-[minmax(0,2fr)_11rem_12rem_minmax(0,2fr)]">
                <div className="min-w-0">
                  <Link href={`/people/${p.id}`} className={cn('font-condensed text-xl font-semibold break-words after:absolute after:inset-0', p.inactive && 'text-soft')}>{p.name}</Link>
                  <p className="text-base text-soft">{common(`role.${p.role}`)}{p.id === me && ` (${t('you')})`}</p>
                </div>
                <div className="self-start pt-1 lg:self-center lg:pt-0">{p.inactive ? <Tag>{t('inactive')}</Tag> : <LoginTag login={p.login} />}</div>
                <div className="col-span-2 flex min-w-0 gap-x-5 lg:contents">
                  {p.phone ? <Contact href={`tel:${p.phone}`} icon={<Phone aria-hidden />} className="shrink-0">{formatPhone(p.phone)}</Contact> : <span className="hidden lg:block" />}
                  {p.email && <Contact href={`mailto:${p.email}`} icon={<Mail aria-hidden />}>{p.email}</Contact>}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <Empty title={t('noMatch.title', { query: filter.q })} action={<Button variant="secondary" onClick={() => choose({ q: '' })}>{t('noMatch.clear')}</Button>}>{t('noMatch.text')}</Empty>
      )}
      {people.length === 1 && (
        <div className="mt-4"><Empty title={t('nobody.title')} action={<ButtonLink href="/people/new">{t('add')}</ButtonLink>}>{t('nobody.text')}</Empty></div>
      )}
    </>
  )
}

/** Above the link that fills the row, so that calling does not open the person. */
const Contact = ({ href, icon, className, children }: { href: string; icon: ReactNode; className?: string; children: string }) => (
  <a href={href} className={cn('relative inline-flex max-w-full min-w-0 items-center gap-1.5 justify-self-start text-congo hover:underline pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0', className)}>
    {icon}
    <span className="truncate">{children}</span>
  </a>
)
