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
import { saveCopy } from './saved-copy'
import { sendAnswer } from './send-answer'
import type { EventShift, MyAnswer } from './types'
import { useOnline } from './use-online'

/** Codes with a text of their own here */
const refusals = ['event_cancelled', 'shift_over', 'not_found'] as const

/**
 * Both answers while one is needed; afterwards only the other one, to change it. Each keeps its place: a second tap
 * on "Accept" must not hit "Decline instead".
 */
export function AnswerButtons({ shift, answer, timeZone, saved, onAnswered }: {
  shift: Pick<EventShift, 'id' | 'name' | 'startsAt' | 'endsAt'>
  answer: MyAnswer['answer']
  timeZone: string
  saved: boolean
  onAnswered?: () => void
}) {
  const t = useTranslations('me')
  const te = useTranslations('errors')
  const response = useTranslations('common.response')
  const router = useRouter()
  const noteId = useId()
  const offline = !useOnline() || saved
  const [tapped, setTapped] = useState<'accepted' | 'declined' | null>(null)
  const group = useRef<HTMLDivElement>(null)
  const toFocus = useRef(false)
  const action = useAction(sendAnswer, {
    onDone: (given) => {
      toast.success(t(`answer.${given}`, { shift: shift.name, day: formatDay(new Date(shift.startsAt), timeZone) }))
      toFocus.current = true
      onAnswered?.()
      void saveCopy()
    },
    onFail: ({ error }) => {
      // A toast, because the entry may move or disappear when the page shows the new state, and a notice inside it with it.
      const refusal = refusals.find((r) => r === error)
      if (refusal) toast.error(t(`refused.${refusal}`))
      else if (error === 'not_signed_in' || error === 'no_answer') toast.error(te(error))
      else if (error !== 'shift_changed') toast.error(t('refused.unexpected'))
      if (refusal || error === 'shift_changed' || error === 'not_signed_in') router.refresh() // without an answer, that would fail too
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
  const button = (to: 'accepted' | 'declined', variant: 'accept' | 'danger' | 'secondary', text: string, icon: React.ReactNode) => (
    <Button
      variant={variant}
      className={cn('px-2', to === 'declined' && 'col-start-2', pending && 'min-h-14 text-lg')}
      busy={action.busy}
      disabled={offline}
      aria-label={t('answer.label', { action: text, shift: shift.name, times })}
      aria-describedby={offline ? noteId : undefined}
      onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault() }} // held down
      onClick={() => {
        setTapped(to)
        action.submit({ shiftId: shift.id, answer: to, startsAt: shift.startsAt, endsAt: shift.endsAt })
      }}
    >
      {action.busy && tapped === to ? t('answer.saving') : <>{icon} {text}</>}
    </Button>
  )
  return (
    <div ref={group} role="group" tabIndex={-1} aria-label={t('answer.label', { action: response(answer), shift: shift.name, times })} className="grid gap-2">
      {action.failure?.error === 'shift_changed' && <Notice tone="warn">{action.message}</Notice>}
      <div className="grid grid-cols-2 gap-3">
        {answer !== 'accepted' && button('accepted', pending ? 'accept' : 'secondary', pending ? t('answer.accept') : t('answer.acceptInstead'), pending && <Check aria-hidden />)}
        {answer !== 'declined' && button('declined', 'danger', pending ? t('answer.decline') : t('answer.declineInstead'), pending && <X aria-hidden />)}
      </div>
      {offline && <p id={noteId} className="font-medium">{t('answer.offline')}</p>}
    </div>
  )
}
