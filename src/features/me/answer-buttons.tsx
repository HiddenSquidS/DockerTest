'use client'
import { Check, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { useAction } from '@/components/use-action'
import { formatRange } from '@/lib/time'
import { answerShift } from './actions'
import { saveCopy } from './saved-copy'
import type { EventShift, MyAnswer } from './types'
import { useOnline } from './use-online'

const refusals = ['event_cancelled', 'shift_over', 'not_found', 'unexpected'] as const
type Refusal = (typeof refusals)[number]
const isRefusal = (code: string): code is Refusal => refusals.some((r) => r === code)

/** Both answers while one is needed; afterwards only the other one, to change it. */
export function AnswerButtons({ shift, answer, timeZone, saved }: { shift: Pick<EventShift, 'id' | 'name' | 'startsAt' | 'endsAt'>; answer: MyAnswer['answer']; timeZone: string; saved: boolean }) {
  const t = useTranslations('me')
  const router = useRouter()
  const noteId = useId()
  const offline = !useOnline() || saved
  const action = useAction(answerShift, {
    onDone: (saved) => {
      toast.success(t(`answer.${saved}`))
      void saveCopy()
    },
    onFail: ({ error }) => {
      // The entry may move or disappear when the page shows the new state, and a notice inside it with it.
      if (error !== 'shift_changed') toast.error(isRefusal(error) ? t(`refused.${error}`) : t('refused.unexpected'))
      router.refresh()
    },
  })
  const times = formatRange(new Date(shift.startsAt), new Date(shift.endsAt), timeZone)
  const button = (to: 'accepted' | 'declined', variant: 'accept' | 'danger' | 'secondary', text: string, icon: React.ReactNode, className?: string) => (
    <Button
      variant={variant}
      className={className}
      busy={action.busy}
      disabled={offline}
      aria-label={t('answer.label', { action: text, shift: shift.name, times })}
      aria-describedby={offline ? noteId : undefined}
      onClick={() => action.submit({ shiftId: shift.id, answer: to, startsAt: shift.startsAt, endsAt: shift.endsAt })}
    >
      {icon} {text}
    </Button>
  )
  return (
    <div className="grid gap-2">
      {action.failure?.error === 'shift_changed' && <Notice tone="warn">{action.message}</Notice>}
      {answer === 'pending' ? (
        <div className="grid grid-cols-2 gap-3">
          {button('accepted', 'accept', t('answer.accept'), <Check aria-hidden />, 'min-h-14 text-lg')}
          {button('declined', 'danger', t('answer.decline'), <X aria-hidden />, 'min-h-14 text-lg')}
        </div>
      ) : answer === 'accepted' ? (
        button('declined', 'danger', t('answer.declineInstead'), null, 'justify-self-start')
      ) : (
        button('accepted', 'secondary', t('answer.acceptInstead'), null, 'justify-self-start')
      )}
      {offline && <p id={noteId} className="font-medium">{t('answer.offline')}</p>}
    </div>
  )
}
