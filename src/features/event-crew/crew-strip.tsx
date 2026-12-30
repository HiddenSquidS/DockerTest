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

/** More pieces than this are too thin to see, and the gaps alone would be wider than the strip. */
const PIECES = 32

/** How a crew stands: one strip of tape per person, or for a large crew one per answer, and the same in words. */
export function CrewStrip({ counts, t, className }: { counts: CrewCounts; t: ReturnType<typeof useTranslations<'crew'>>; className?: string }) {
  const present = states.filter(([key]) => counts[key] > 0)
  if (!present.length) return <p className={cn('text-soft', className)}>{t('counts.nobody')}</p>
  const each = present.reduce((sum, [key]) => sum + counts[key], 0) <= PIECES
  return (
    <div className={className}>
      <div aria-hidden className="mb-1 flex h-2 max-w-48 gap-0.5">
        {present.flatMap(([key, look]) => Array.from({ length: each ? counts[key] : 1 }, (_, i) => (
          <span key={`${key}${i}`} style={{ flexGrow: each ? 1 : counts[key] }} className={cn('h-1.5 min-w-1 basis-0 self-center rounded-full', look)} />
        )))}
      </div>
      <p className="num text-soft">{present.map(([key], i) => <Fragment key={key}>{i > 0 && ' '}<span className="inline-block">{t(`counts.${key}`, { count: counts[key] })}{i < present.length - 1 && ','}</span></Fragment>)}</p>
    </div>
  )
}
