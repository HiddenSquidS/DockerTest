'use client'
import { useTranslations } from 'next-intl'
import { useId, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { AppError } from '@/lib/errors'
import { typedInWords, type LocalTime } from '@/lib/local-time'
import { toInstant } from '@/lib/time'
import { Input } from './ui/form'

/** What is special about a local time: the clocks skip it, repeat it, or nothing. */
function check(local: string, timeZone: string): 'missing' | 'twice' | null {
  try {
    toInstant(local, timeZone)
  } catch (error) {
    if (error instanceof AppError && error.code === 'local_time_missing') return 'missing'
    if (error instanceof AppError && error.code === 'local_time_twice') return 'twice'
  }
  return null
}

/**
 * Date and time on the clock of `timeZone`. Asks which of two moments is meant when the clocks go back, and says so
 * when a time does not exist (FR-EVT-2). The browser writes dates its own way, perhaps the month first, so what is chosen
 * stands below in words. Half-filled values are passed on as typed; the schema refuses them.
 */
export function DateTimeInput({ label, value, onChange, timeZone, hint, error, disabled, className }: {
  label: ReactNode
  value: LocalTime
  onChange: (value: LocalTime) => void
  timeZone: string
  hint?: ReactNode
  error?: ReactNode
  disabled?: boolean
  className?: string
}) {
  const t = useTranslations('common.time')
  const id = useId()
  const [date = '', time = ''] = value.local.split('T')
  const set = (d: string, tm: string) => onChange({ local: d || tm ? `${d}T${tm}` : '' })
  const special = check(value.local, timeZone)
  const problem = error || (special === 'missing' ? t('missing') : null)
  const words = typedInWords(value.local)
  const described = [words && `${id}-words`, hint && `${id}-hint`, problem && `${id}-error`].filter(Boolean).join(' ') || undefined
  const shared = { disabled, 'aria-invalid': problem ? (true as const) : undefined, 'aria-describedby': described }
  return (
    <fieldset disabled={disabled} className={cn('grid min-w-0 content-start gap-1.5', className)}>
      <legend className="mb-1.5 font-medium">{label}</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(7.5rem,100%),1fr))] gap-2 max-sm:[&_input]:px-2">
        <Input type="date" aria-label={t('date')} value={date} onChange={(e) => set(e.target.value, time)} {...shared} />
        <Input type="time" aria-label={t('time')} value={time} onChange={(e) => set(date, e.target.value)} {...shared} />
      </div>
      {words && <p id={`${id}-words`} className="num text-sm text-soft">{words}</p>}
      {special === 'twice' && (
        <div className="grid rounded-control bg-wait-pale px-3 py-2 text-wait-ink" role="radiogroup" aria-label={t('twice')}>
          <p>{t('twice')}</p>
          {(['earlier', 'later'] as const).map((which) => (
            <label key={which} className="flex tap items-center gap-2">
              <input type="radio" name={`${id}-which`} className="size-5 accent-ink" checked={value.which === which} onChange={() => onChange({ ...value, which })} />
              {t(which)}
            </label>
          ))}
        </div>
      )}
      {hint && <p id={`${id}-hint`} className="text-sm text-soft">{hint}</p>}
      {problem && <p id={`${id}-error`} className="text-sm font-medium text-stop-ink">{problem}</p>}
    </fieldset>
  )
}
