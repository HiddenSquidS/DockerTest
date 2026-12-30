'use client'
import { Check, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { useAction } from '@/components/use-action'
import { cn } from '@/lib/cn'
import { formatDay, formatRange } from '@/lib/time'
import { answerShift } from './actions'
import { saveCopy } from './saved-copy'
import type { AnswerInput } from './schemas'
import type { EventShift, MyAnswer, MyEvent } from './types'
import { useOnline } from './use-online'

/** Codes with a text of their own here */
const refusals = ['event_cancelled', 'shift_over', 'not_found'] as const
/** The page showed other times or another place. A notice says so while the new ones appear. */
const isOldPage = (error: string) => error === 'shift_changed' || error === 'place_changed'

/**
 * Both answers while one is needed; afterwards only the other one, to change it. Each keeps its place: a second tap
 * on "Accept" must not hit "Decline instead".
 */
export function AnswerButtons({ shift, answer, event, saved, onAnswered }: {
  shift: Pick<EventShift, 'id' | 'name' | 'startsAt' | 'endsAt'>
  answer: MyAnswer['answer']
  event: Pick<MyEvent, 'place' | 'address' | 'timeZone'>
  saved: boolean
  onAnswered?: () => void
}) {
  const { place, address, timeZone } = event
  const t = useTranslations('me')
  const te = useTranslations('errors')
  const response = useTranslations('common.response')
  const router = useRouter()
  const noteId = useId()
  const offline = !useOnline() || saved
  const [tapped, setTapped] = useState<'accepted' | 'declined' | null>(null)
  const group = useRef<HTMLDivElement>(null)
  const toFocus = useRef(false)
  const action = useAction(async (input: AnswerInput) => {
    const result = await answerShift(input)
    void saveCopy() // also if they have gone to another page meanwhile, or are told that the shift changed
    return result
  }, {
    onDone: (given) => {
      toast.success(t(`answer.${given}`, { shift: shift.name, day: formatDay(new Date(shift.startsAt), timeZone) }))
      toFocus.current = true
      onAnswered?.()
    },
    onFail: ({ error }) => {
      // A toast, because the entry may move or disappear when the page shows the new state, and a notice inside it with it.
      const refusal = refusals.find((r) => r === error)
      if (refusal) toast.error(t(`refused.${refusal}`))
      else if (!isOldPage(error)) toast.error(te(error), { duration: 10_000 })
      if (refusal || isOldPage(error) || error === 'not_signed_in') router.refresh() // without an answer, that would fail too
    },
  })
  // The button that was pressed is gone. The focus stays with this shift, but not on the other button: pressing Enter
  // once more would turn the answer round.
  useEffect(() => {
    if (action.busy || !toFocus.current) return
    toFocus.current = false
    if (document.activeElement?.matches('body, h1, h2, h3')) group.current?.focus({ preventScroll: true })
  }, [action.busy, answer])

  const times = formatRange(new Date(shift.startsAt), new Date(shift.endsAt), timeZone)
  const pending = answer === 'pending'
  const button = (to: 'accepted' | 'declined', variant: 'primary' | 'danger' | 'secondary', text: string, icon: React.ReactNode) => (
    <Button
      variant={variant}
      className={cn('px-2', to === 'declined' && '-col-end-1', pending && 'min-h-12 text-base')}
      busy={action.busy}
      disabled={offline}
      aria-label={t('answer.label', { action: text, shift: shift.name, times })}
      aria-describedby={offline ? noteId : undefined}
      onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault() }} // held down
      onClick={() => {
        setTapped(to)
        action.submit({ shiftId: shift.id, answer: to, startsAt: shift.startsAt, endsAt: shift.endsAt, place, address })
      }}
    >
      {action.busy && tapped === to ? t('answer.saving') : <>{icon} {text}</>}
    </Button>
  )
  return (
    <div ref={group} role="group" tabIndex={-1} aria-label={t('answer.label', { action: response(answer), shift: shift.name, times })} className="grid gap-2">
      {action.failure && isOldPage(action.failure.error) && (
        <Notice tone="warn">{action.failure.error === 'place_changed' ? t('refused.place_changed', { place: String(action.failure.details?.place) }) : action.message}</Notice>
      )}
      {/* Two columns, or one if letters are very large. "Decline" keeps its place, so that tapping twice cannot hit it. */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(max(7rem,40%),100%),1fr))] gap-3">
        {answer !== 'accepted' && button('accepted', pending ? 'primary' : 'secondary', pending ? t('answer.accept') : t('answer.acceptInstead'), pending && <Check aria-hidden />)}
        {answer !== 'declined' && button('declined', 'danger', pending ? t('answer.decline') : t('answer.declineInstead'), pending && <X aria-hidden />)}
      </div>
      {offline && <p id={noteId} className="font-medium">{t('answer.offline')}</p>}
    </div>
  )
}
