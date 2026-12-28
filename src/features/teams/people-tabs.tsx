import { useTranslations } from 'next-intl'
import Link from '@/components/link'
import { cn } from '@/lib/cn'

const tabs = [['people', '/people'], ['teams', '/people/teams']] as const

/** Above both lists, for those who may change teams. The look of the views of the events page. */
export function PeopleTabs({ current }: { current: 'people' | 'teams' }) {
  const t = useTranslations('teams.tabs')
  return (
    <nav aria-label={t('label')} className="mb-5 flex gap-1 rounded-control bg-floor p-1 sm:w-fit">
      {tabs.map(([tab, href]) => (
        <Link
          key={tab}
          href={href}
          aria-current={tab === current ? 'page' : undefined}
          className={cn('grid min-h-8 flex-1 place-items-center rounded-input border border-transparent px-4 text-sm font-medium text-soft hover:text-ink pointer-coarse:min-h-11', tab === current && 'border-line bg-paper text-ink shadow-button')}
        >
          {t(tab)}
        </Link>
      ))}
    </nav>
  )
}
