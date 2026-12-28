'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import type { useAction } from '@/components/use-action'
import { useIntoView } from '@/components/use-into-view'
import { cn } from '@/lib/cn'
import { groupClashes } from './groups'
import { ClashText } from './clash-text'
import type { Clash } from './queries'
import type { EventInfo } from './section'

type Failed = Pick<ReturnType<typeof useAction>, 'failure' | 'message' | 'clear'>

/** Why a change was refused, naming the gear and the event that has it, and what to do next. */
export function Refusal({ of, event, className }: { of: Failed; event: EventInfo; className?: string }) {
  const ref = useIntoView(of.failure)
  return of.failure && <div ref={ref} className={cn('scroll-my-4', className)}><Reason of={of} event={event} /></div>
}

function Reason({ of: { failure, message, clear }, event }: { of: Failed; event: EventInfo }) {
  const t = useTranslations('gear.refused')
  const common = useTranslations('common')
  const router = useRouter()
  if (!failure) return null
  const details = failure.details ?? {}

  if (failure.error === 'gear_conflicts') {
    const clashes = details.clashes as Clash[]
    return (
      <Notice tone="error" title={t('title')}>
        <ul className="mt-1 grid gap-1">
          {groupClashes(clashes).map((clash) => <li key={clash.key}><ClashText clash={clash} event={event} /></li>)}
        </ul>
        <p className="mt-1">{t(clashes.some((clash) => clash.assetLabel) ? 'nextUnits' : 'nextPieces')}</p>
      </Notice>
    )
  }
  if (failure.error === 'not_enough_free')
    return (
      <Notice tone="error" title={t('notEnough', { item: String(details.itemName), free: Number(details.free), wanted: Number(details.wanted) })}>
        {t('notEnoughNext')}
      </Notice>
    )
  if (failure.error === 'unit_not_bookable' && details.assetLabel)
    return <Notice tone="error">{t('notBookable', { unit: String(details.assetLabel), item: String(details.itemName), state: String(details.state) })}</Notice>

  const outdated = failure.error === 'reload' || failure.error === 'not_found'
  return (
    <Notice tone="error" action={outdated && <Button size="small" variant="secondary" onClick={() => { clear(); router.refresh() }}>{common('reload')}</Button>}>
      {failure.error === 'gear_just_left' ? t('justLeft') : message}
    </Notice>
  )
}
