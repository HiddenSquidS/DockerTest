'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Panel, SectionHeader } from '@/components/ui/page'
import { useAction } from '@/components/use-action'
import { OverlapList } from '@/features/event-crew/overlap-list'
import type { Overlap } from '@/features/event-crew/overlaps'
import { ClashList } from '@/features/event-gear/clash-text'
import { groupClashes, stopsConfirming } from '@/features/event-gear/groups'
import type { Clash } from '@/features/event-gear/queries'
import type { ActionResult } from '@/lib/action'
import { formatDateTime } from '@/lib/time'
import type { TimesPreview } from './save-times'
import { TellNames } from './tell-names'
import { leftAlready, type Changes, type EventPlan } from './times'

type Run<I, T> = (input: I & { allowed: string[] }) => Promise<ActionResult<T>>

/**
 * Asks the server what saving `input` would do whenever it changes, and saves it. `input` is null while there is
 * nothing to save or something to correct. Overlaps on the screen are sent along as allowed.
 */
export function useSaveTimes<I extends object>({ eventId, input, look, save, done }: {
  eventId: string
  input: I | null
  look: Run<I, TimesPreview>
  save: Run<I, { told: number }>
  done: (told: number) => string
}) {
  const router = useRouter()
  const key = input && JSON.stringify(input)
  const [seen, setSeen] = useState<{ key: string; result: ActionResult<TimesPreview> } | null>(null)
  const [sent, setSent] = useState<string | null>(null)
  const saving = useAction(save, {
    onDone: ({ told }) => {
      toast.success(done(told))
      router.push(`/events/${eventId}`)
    },
  })
  useEffect(() => {
    if (!key) return
    let stale = false
    const timer = setTimeout(async () => {
      const result = await look({ ...(JSON.parse(key) as I), allowed: [] }).catch(() => ({ ok: false as const, error: 'unexpected' as const }))
      if (!stale) setSeen({ key, result })
    }, 500)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [key, look])

  const result = seen && seen.key === key ? seen.result : null
  const preview = result?.ok ? result.data : null
  // What the last try to save ran into counts only while the form still says the same.
  const failure = sent === key ? saving.failure : null
  const late = failure?.details as { clashes?: Clash[]; overlaps?: Overlap[] } | undefined
  const overlaps = late?.overlaps ?? preview?.overlaps ?? []
  return {
    looking: key !== null && !result,
    preview,
    clashes: late?.clashes ?? preview?.clashes ?? [],
    refused: Boolean(late?.clashes) || (preview?.refused ?? false),
    overlaps,
    error: failure && !late?.clashes && !late?.overlaps ? failure.error : result && !result.ok ? result.error : null,
    busy: saving.busy,
    submit: () => {
      if (!input) return
      setSent(key)
      saving.submit({ ...input, allowed: overlaps.map((o) => o.key) })
    },
  }
}

/** Before saving new times: who is told, which gear and crew get in the way, and gear that may already be gone. */
export function TimesEffect({ plan, timeZone, changes, now, state }: { plan: EventPlan; timeZone: string; changes: Changes; now: Date; state: ReturnType<typeof useSaveTimes> }) {
  const t = useTranslations('events')
  const errors = useTranslations('errors')
  const common = useTranslations('common')
  const { preview, clashes, refused, overlaps, error } = state
  const tentative = plan.status === 'tentative'
  const event = { id: plan.eventId, timeZone, confirmed: !tentative }
  const stops = tentative ? clashes.filter(stopsConfirming) : clashes
  const left = leftAlready(plan, changes, now)
  return (
    <Panel aria-live="polite">
      <SectionHeader title={t('effect.title')} className="mb-2" />
      <div className="grid gap-4">
        {error && <Notice tone="error" action={error === 'reload' && <Button variant="secondary" size="small" onClick={() => location.reload()}>{common('reload')}</Button>}>{errors(error)}</Notice>}
        {state.looking && <p className="text-soft">{t('told.looking')}</p>}
        {refused && (
          <div>
            <Notice tone="error" title={t('effect.refusedTitle')}>{t('effect.refusedText')}</Notice>
            <ClashList clashes={groupClashes(clashes)} event={event} className="mt-2" />
          </div>
        )}
        {preview && !refused && (
          <div>
            <p>
              {tentative ? t('effect.tentative') : t('effect.told', { count: preview.told.length })} {preview.askAgain > 0 && t('effect.again', { count: preview.askAgain })}
            </p>
            <TellNames told={preview.told} />
            {plan.hasGear && !stops.length && <p>{t('effect.gearFine')}</p>}
          </div>
        )}
        {left.length > 0 && (
          <Notice tone="warn" title={t('effect.leftTitle')}>
            {left.map(({ key, until }) => <p key={key}>{t('effect.left', { name: key === 'gearOut' ? t('effect.eventGear') : plan.items.find((i) => i.key === key)!.name, time: formatDateTime(until, timeZone) })}</p>)}
          </Notice>
        )}
        {overlaps.length > 0 && (
          <div>
            <Notice tone="warn" title={t('effect.overlapsTitle', { count: new Set(overlaps.map((o) => o.employeeId)).size })} />
            <OverlapList overlaps={overlaps} />
          </div>
        )}
        {tentative && stops.length > 0 && (
          <div>
            <Notice tone="warn" title={t('effect.clashesTentative')}>{t('effect.clashesTentativeText')}</Notice>
            <ClashList clashes={groupClashes(stops)} event={event} className="mt-2" />
          </div>
        )}
      </div>
    </Panel>
  )
}
