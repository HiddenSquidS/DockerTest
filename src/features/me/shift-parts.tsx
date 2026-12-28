import { Check, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Tag } from '@/components/ui/feedback'
import { formatRange, formatRangeWithZone, zoneName } from '@/lib/time'
import type { MyAnswer, MyEvent } from './types'

/** Tape on the left edge of a row, in the colour of its state. The tag beside it says the same in a word. */
export const tape = (mine: MyAnswer, cancelled: boolean) =>
  cancelled ? 'border-l-field' : { pending: 'border-l-wait', accepted: 'border-l-go', declined: 'border-l-stop' }[mine.answer]

export function AnswerTag({ mine, cancelled }: { mine: MyAnswer; cancelled: boolean }) {
  const t = useTranslations('common')
  if (cancelled) return <Tag look="cancelled">{t('status.cancelled')}</Tag>
  if (mine.answer === 'accepted') return <Tag look="go"><Check aria-hidden className="size-3.5" />{t('response.accepted')}</Tag>
  if (mine.answer === 'declined') return <Tag look="stop"><X aria-hidden className="size-3.5" />{t('response.declined')}</Tag>
  return <Tag look="wait">{t('response.pending')}</Tag>
}

/** Why an answer is needed again, with the times that no longer count */
export function AskedAgain({ mine, event }: { mine: MyAnswer; event: MyEvent }) {
  const t = useTranslations('me')
  if (!mine.again) return null
  const { oldStartsAt, oldEndsAt, oldTimeZone } = mine
  const old = oldStartsAt && oldEndsAt && ([new Date(oldStartsAt), new Date(oldEndsAt)] as const)
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Tag look="wait">{t(`again.${mine.again}`)}</Tag>
      {old && (
        <span className="text-soft">
          {oldTimeZone ? t('beforeElsewhere', { times: formatRangeWithZone(...old, oldTimeZone), zone: zoneName(event.timeZone) }) : t('before', { times: formatRange(...old, event.timeZone) })}
        </span>
      )}
    </p>
  )
}
