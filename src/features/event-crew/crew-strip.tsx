import type { useTranslations } from 'next-intl'
import { Fragment } from 'react'
import { cn } from '@/lib/cn'

export type CrewCounts = { accepted: number; waiting: number; declined: number; notAsked: number }

export function countCrew(crew: { response: string; askedAt: Date | null }[]): CrewCounts {
  const of = (test: (p: (typeof crew)[number]) => boolean) => crew.filter(test).length
  return {
    accepted: of((p) => p.response === 'accepted'),
    waiting: of((p) => p.response === 'pending' && !!p.askedAt),
    declined: of((p) => p.response === 'declined'),
    notAsked: of((p) => p.response === 'pending' && !p.askedAt),
  }
}

const states = [
  ['accepted', 'bg-go'],
  ['waiting', 'bg-wait'],
  ['declined', 'bg-stop'],
  ['notAsked', 'tentative-fill'],
] as const

/** How a crew stands: one strip of tape per person, and the same in words. */
export function CrewStrip({ counts, t, className }: { counts: CrewCounts; t: ReturnType<typeof useTranslations<'crew'>>; className?: string }) {
  const present = states.filter(([key]) => counts[key] > 0)
  if (!present.length) return <p className={cn('text-soft', className)}>{t('counts.nobody')}</p>
  return (
    <div className={className}>
      <div aria-hidden className="mb-1 flex h-2 max-w-48 gap-0.5">
        {present.flatMap(([key, look]) => Array.from({ length: counts[key] }, (_, i) => <span key={`${key}${i}`} className={cn('h-1.5 min-w-0 flex-1 self-center rounded-full', look)} />))}
      </div>
      <p className="num text-soft">{present.map(([key], i) => <Fragment key={key}>{i > 0 && ', '}<span className="whitespace-nowrap">{t(`counts.${key}`, { count: counts[key] })}</span></Fragment>)}</p>
    </div>
  )
}
