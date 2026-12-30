'use client'
import { useTranslations } from 'next-intl'
import { useState, type ReactNode } from 'react'
import { DateTimeInput } from '@/components/date-time-input'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { toAppError, type ErrorCode } from '@/lib/errors'
import { localTimeSchema, readLocalTime, writeLocalTime, type LocalTime } from '@/lib/local-time'
import { formatDateTime, formatRange } from '@/lib/time'
import type { GearTimes } from './schemas'
import type { EventInfo } from './section'

/** The moment that was typed, or why there is none yet. */
function read(value: LocalTime, timeZone: string): { at: Date; error?: never } | { at?: never; error: ErrorCode } {
  if (!localTimeSchema.safeParse(value).success) return { error: 'invalid' }
  try {
    return { at: readLocalTime(value, timeZone) }
  } catch (error) {
    return { error: toAppError(error).code }
  }
}

/**
 * Own gear times on the event's clock, or back to the event's times. Points out what is allowed but unusual (BR-1), and
 * gear that has left and would count as free again (FR-EVT-4).
 */
export function TimesForm({ event, start, leftAt, hasOwn, submit, onSubmit, busy, children }: {
  event: EventInfo
  start: { out: Date; back: Date }
  /** Earliest gear-out time of the lines being changed, if they are on the event already */
  leftAt?: Date
  hasOwn: boolean
  submit: ReactNode
  onSubmit: (times: GearTimes) => void
  busy?: boolean
  children?: ReactNode
}) {
  const t = useTranslations('gear.times')
  const errors = useTranslations('errors')
  const common = useTranslations('common')
  const [out, setOut] = useState(() => writeLocalTime(start.out, event.timeZone))
  const [back, setBack] = useState(() => writeLocalTime(start.back, event.timeZone))
  const [tried, setTried] = useState(false)
  const [warned, setWarned] = useState(false)
  useLeaveQuestion([out, back], !!busy)
  const [typedOut, typedBack] = [read(out, event.timeZone), read(back, event.timeZone)]
  const [outAt, backAt] = [typedOut.at, typedBack.at]

  const explain = (code?: ErrorCode) => (tried && code ? (code === 'invalid' ? common('time.incomplete') : errors(code)) : undefined)
  const savedBack = writeLocalTime(start.back, event.timeZone)
  const backChanged = backAt && (savedBack.local !== back.local || savedBack.which !== back.which)
  const problem = {
    out: explain(typedOut.error),
    back: explain(typedBack.error) ?? (outAt && backAt && outAt >= backAt ? t('order') : backChanged && +backAt < +event.now - 60_000 ? t('past') : undefined),
  }
  const left = leftAt && leftAt < event.now
  // From when the gear would be out again, if that is still ahead: as typed, or the event's time once that was asked for
  const outAgain = left && [warned && event.gearOutAt, outAt].find((at) => at && at > event.now)
  const outside = outAt && backAt && !problem.back && (outAt < event.gearOutAt || backAt > event.gearBackAt)

  /** Asks once if that would make gear free that is out. */
  const useEventTimes = () => {
    setWarned(true)
    if (warned || !left || event.gearOutAt <= event.now) onSubmit(null)
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setTried(true)
        if (outAt && backAt && !problem.back) onSubmit({ out, back })
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <DateTimeInput label={t('out')} value={out} onChange={(value) => { setOut(value); setWarned(false) }} timeZone={event.timeZone} error={problem.out} />
        <div>
          <DateTimeInput label={t('back')} value={back} onChange={setBack} timeZone={event.timeZone} error={problem.back} />
          {left && start.back > event.now && <Button variant="secondary" size="small" className="mt-1" onClick={() => setBack(writeLocalTime(new Date(), event.timeZone))}>{t('backNow')}</Button>}
        </div>
      </div>
      <div className="mt-4 grid gap-2 empty:hidden">
        {outAgain && <Notice tone="warn">{t('maybeOut', { time: formatDateTime(outAgain, event.timeZone) })}</Notice>}
        {outside && <Notice>{t('outside', { times: formatRange(event.gearOutAt, event.gearBackAt, event.timeZone) })}</Notice>}
        {children}
      </div>
      <Actions>
        <Button type="submit" busy={busy}>{submit}</Button>
        {hasOwn && <Button variant="secondary" busy={busy} onClick={useEventTimes}>{t('useEvent')}</Button>}
      </Actions>
    </form>
  )
}
