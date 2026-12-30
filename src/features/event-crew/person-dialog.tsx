'use client'
import { Mail, Phone } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { formatRange } from '@/lib/time'
import { allowOverlap, askAgain, changeDuty, recordAnswer, takeOff } from './actions'
import { OverlapConfirm } from './overlap-confirm'
import type { CrewMember, CrewShift } from './queries'
import type { CrewEvent } from './shift-dialog'
import { isExpected } from './time-change'
import { useCrewAction } from './use-crew-action'
import { useDialog } from './use-dialog'

type Props = { event: CrewEvent; shift: Omit<CrewShift, 'crew'>; person: Omit<CrewMember, 'overlaps' | 'undelivered'> }

/** Everything a manager can do with one person on one shift */
export function PersonButton(props: Props) {
  const t = useTranslations('crew.person')
  const { event, shift, person } = props
  const { open, onOpenChange, close } = useDialog()
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={person.name}
      description={`${shift.name}, ${formatRange(shift.startsAt, shift.endsAt, event.timeZone)}`}
      trigger={<Button size="small" variant="secondary" aria-label={t('changeNamed', { name: person.name, shift: shift.name })}>{t('change')}</Button>}
    >
      <PersonActions {...props} onClose={close} />
    </Dialog>
  )
}

function PersonActions({ event, shift, person, onClose }: Props & { onClose: () => void }) {
  const t = useTranslations('crew.person')
  const crew = useTranslations('crew')
  const place = { eventId: event.id, shiftId: shift.id, employeeId: person.employeeId }
  const confirmed = event.status === 'confirmed'
  const finish = (text: string) => {
    toast.success(text)
    onClose()
  }
  const [duty, setDuty] = useState(person.duty ?? '')
  const [answered, setAnswered] = useState<'accepted' | 'declined'>('accepted')
  const answer = useCrewAction(recordAnswer, () => finish(t(answered === 'accepted' ? 'recordedYes' : 'recordedNo', { name: person.name })))
  const again = useCrewAction(askAgain, ({ told }) => finish(t(!confirmed ? 'askedLater' : told ? 'askedAgainDone' : 'askedAgainMissed', { name: person.name })))
  const job = useAction(changeDuty, { onDone: () => finish(t('dutySaved')) })
  useLeaveQuestion(duty, job.busy)
  const off = useAction(takeOff, {
    onDone: ({ told }) => finish(`${t('takenOff', { name: person.name, shift: shift.name })} ${crew('told', { count: told })}`.trim()),
  })

  const asking = [answer, again].find((a) => a.overlaps)
  if (asking?.overlaps) return <OverlapConfirm overlaps={asking.overlaps} busy={asking.busy} onAllow={asking.allow} onBack={asking.clear} />

  const busy = answer.busy || again.busy || job.busy || off.busy
  const message = answer.message ?? again.message ?? job.message ?? off.message
  const record = (response: 'accepted' | 'declined') => {
    setAnswered(response)
    answer.submit({ ...place, response, was: { startsAt: shift.startsAt, endsAt: shift.endsAt } })
  }
  /** Taking someone off is never urgent, so no SMS goes out (BR-17). */
  const hears = confirmed && !shift.over && person.active && isExpected(person) ? (person.reach === 'normal' ? 'takeOffTold' : 'takeOffMissed') : 'takeOffQuiet'
  return (
    <div className="divide-y divide-line [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
      {message && <div><Notice tone="error">{message}</Notice></div>}
      {(person.phone || person.email) && (
        <div className="flex flex-wrap gap-x-5">
          {person.phone && <Contact href={`tel:${person.phone.number}`} icon={<Phone aria-hidden />}>{t('call', { phone: person.phone.text })}</Contact>}
          {person.email && <Contact href={`mailto:${person.email}`} icon={<Mail aria-hidden />}>{t('email', { email: person.email })}</Contact>}
        </div>
      )}
      {!shift.over && person.active && (
        <div>
          <h3>{t('answer')}</h3>
          <p className="mt-1 text-soft">{confirmed ? t('answerHint', { name: person.name }) : t('notConfirmed')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {confirmed && person.response !== 'accepted' && <Button variant="primary" busy={busy} onClick={() => record('accepted')}>{t('yes')}</Button>}
            {confirmed && person.response !== 'declined' && <Button variant="danger" busy={busy} onClick={() => record('declined')}>{t('no')}</Button>}
            {person.response === 'declined' && <Button variant="secondary" busy={busy} onClick={() => again.submit(place)}>{t('askAgain')}</Button>}
          </div>
        </div>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          job.submit({ ...place, duty })
        }}
      >
        <Field label={t('duty')} className="min-w-[min(12rem,100%)] flex-1">{(p) => <Input {...p} value={duty} maxLength={60} onChange={(e) => setDuty(e.target.value)} />}</Field>
        <Button type="submit" variant="secondary" busy={busy}>{t('saveDuty')}</Button>
      </form>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="danger" busy={busy} onClick={() => off.submit(place)}>{t('takeOff')}</Button>
        <p className="text-soft">{t(hears, { name: person.name })}</p>
      </div>
    </div>
  )
}

const Contact = ({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) => (
  <a href={href} className="inline-flex tap min-w-0 items-center gap-2 font-medium break-all text-blue hover:underline [&_svg]:size-4 [&_svg]:shrink-0">
    {icon}
    {children}
  </a>
)

/** For an overlap that is already there and that nobody has allowed yet */
export function AllowOverlapButton({ overlap, name }: { overlap: { key: string; eventId: string; shiftId: string; employeeId: string }; name: string }) {
  const t = useTranslations('crew.overlap')
  const { submit, busy } = useAction(allowOverlap, { done: t('allowed'), toastErrors: true })
  return <Button size="small" variant="secondary" busy={busy} aria-label={t('allowBothFor', { name })} onClick={() => submit(overlap)}>{t('allowBoth')}</Button>
}
