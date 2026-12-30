'use client'
import { useFormatter, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { useState, type SubmitEvent } from 'react'
import { toast } from 'sonner'
import { DateTimeInput } from '@/components/date-time-input'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { focusFirstError, useProblemText } from '@/features/events/form-parts'
import { Missed } from '@/features/events/tell-names'
import { writeLocalTime, type LocalTime } from '@/lib/local-time'
import { cleanText, readProblem } from '@/lib/text'
import { formatRange } from '@/lib/time'
import { addShift, changeShift, deleteShift } from './actions'
import { OverlapConfirm } from './overlap-confirm'
import type { CrewMember, CrewShift } from './queries'
import { addShiftSchema } from './schemas'
import { dayOf, followStart, readShiftTimes } from './shift-times'
import { afterTimeChange, crewNow, isExpected } from './time-change'
import { useCrewAction } from './use-crew-action'
import { useDialog } from './use-dialog'

export type CrewEvent = { id: string; status: 'tentative' | 'confirmed' | 'cancelled'; timeZone: string; startsAt: Date; endsAt: Date; gearOutAt: Date; gearBackAt: Date }

export function AddShiftButton({ event, first }: { event: CrewEvent; first: boolean }) {
  const t = useTranslations('crew.shift')
  const { open, onOpenChange, close } = useDialog()
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('add')} trigger={<Button size="small" variant="secondary" className="max-sm:order-first">{t('add')}</Button>}>
      <ShiftForm event={event} first={first} onClose={close} />
    </Dialog>
  )
}

export function EditShiftButton({ event, shift }: { event: CrewEvent; shift: CrewShift }) {
  const t = useTranslations('crew.shift')
  const { open, onOpenChange } = useDialog()
  const [deleting, setDeleting] = useState(false)
  const change = (next: boolean) => {
    onOpenChange(next)
    setDeleting(false)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={change}
      title={t(deleting ? 'deleteTitle' : 'editTitle', { name: shift.name })}
      trigger={<Button size="small" variant="secondary" aria-label={t('editNamed', { name: shift.name })}>{t('edit')}</Button>}
    >
      {deleting ? (
        <DeleteShift event={event} shift={shift} onClose={() => change(false)} onBack={() => setDeleting(false)} />
      ) : (
        <ShiftForm event={event} shift={shift} onClose={() => change(false)} onDelete={() => setDeleting(true)} />
      )}
    </Dialog>
  )
}

function ShiftForm({ event, shift, first = false, onClose, onDelete }: { event: CrewEvent; shift?: CrewShift; first?: boolean; onClose: () => void; onDelete?: () => void }) {
  const t = useTranslations('crew.shift')
  const crew = useTranslations('crew')
  const common = useTranslations('common')
  const names = useNames()
  const zone = event.timeZone
  const suggested = first ? { startsAt: event.gearOutAt, endsAt: event.gearBackAt } : { startsAt: event.startsAt, endsAt: event.endsAt }
  const [name, setName] = useState(shift?.name ?? (first ? t('wholeEvent') : ''))
  const [start, setStart] = useState(() => writeLocalTime((shift ?? suggested).startsAt, zone))
  const [end, setEnd] = useState(() => writeLocalTime((shift ?? suggested).endsAt, zone))
  const [day, setDay] = useState(dayOf(start))
  const [tried, setTried] = useState(false)
  const [opened] = useState(shift) // what was on screen when editing began; the page may refresh underneath

  const done = (key: 'added' | 'saved') => ({ told }: { told: number }) => {
    toast.success(`${t(key, { name: cleanText(name) })} ${crew('told', { count: told })}`.trim())
    onClose()
  }
  const add = useAction(addShift, { onDone: done('added') })
  const edit = useCrewAction(changeShift, done('saved'))
  const { busy, failure } = opened ? edit : add
  const message = opened ? edit.message : add.message
  useLeaveQuestion([name, start, end], busy)

  const { times, problems } = readShiftTimes({ start, end }, zone, opened)
  const timeError = useProblemText(problems, tried)
  if (edit.overlaps) return <OverlapConfirm overlaps={edit.overlaps} busy={edit.busy} onAllow={edit.allow} onBack={edit.clear} />

  const input = { eventId: event.id, name, start, end }
  const wrongName = addShiftSchema.shape.name.safeParse(name).error?.issues[0]
  const nameError = () => {
    if (!wrongName || (!tried && wrongName.code !== 'too_big')) return undefined
    const { key, max } = readProblem(wrongName.message)
    return t(key as 'nameMissing' | 'tooLong', { max })
  }
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setTried(true)
    if (wrongName || !times) focusFirstError(e.currentTarget)
    else if (opened) edit.submit({ ...input, shiftId: opened.id, was: { name: opened.name, startsAt: opened.startsAt, endsAt: opened.endsAt } })
    else add.submit(input)
  }
  const changeStart = (next: LocalTime) => {
    const now = followStart({ day, end }, next)
    setStart(next)
    setDay(now.day)
    setEnd(now.end)
  }

  const outside = times && (times.startsAt < event.gearOutAt || times.endsAt > event.gearBackAt)
  const heard = opened && shift && times && afterTimeChange(shift.crew.filter((p) => p.active), event.status === 'confirmed', opened, times)
  const { askedAgain, told } = heard ?? { askedAgain: [], told: [] }
  return (
    <form className="grid gap-5" noValidate onSubmit={save}>
      {message && <Notice tone="error">{failure?.error === 'reload' ? t('failedChange') : message}</Notice>}
      <Field label={t('name')} hint={first ? undefined : t('nameHint')} error={nameError()}>
        {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <DateTimeInput label={t('start')} value={start} onChange={changeStart} timeZone={zone} error={timeError('start')} />
      <DateTimeInput label={t('end')} value={end} onChange={setEnd} timeZone={zone} error={timeError('end')} />
      {outside && <Notice>{t('outsideHint', { range: formatRange(event.gearOutAt, event.gearBackAt, zone) })}</Notice>}
      {[...askedAgain, ...told].some(isReached) && (
        <Notice tone="warn">
          {askedAgain.some(isReached) && <p>{t('askedAgain', { names: names(askedAgain.filter(isReached)) })}</p>}
          {told.some(isReached) && <p>{t('newTimes', { names: names(told.filter(isReached)) })}</p>}
        </Notice>
      )}
      <Missed people={missedOf([...askedAgain, ...told])} />
      <Actions className="mt-1">
        <Button type="submit" busy={busy}>{shift ? common('save') : t('add')}</Button>
        <Button variant="quiet" onClick={onClose}>{common('keep')}</Button>
        {onDelete && <Button variant="danger" className="sm:ml-auto" onClick={onDelete}>{t('delete')}</Button>}
      </Actions>
    </form>
  )
}

function DeleteShift({ event, shift, onClose, onBack }: { event: CrewEvent; shift: CrewShift; onClose: () => void; onBack: () => void }) {
  const t = useTranslations('crew.shift')
  const crew = useTranslations('crew')
  const common = useTranslations('common')
  const names = useNames()
  const router = useRouter()
  const { submit, busy, message, failure } = useAction(deleteShift, {
    onDone: ({ told }) => {
      toast.success(`${t('deleted', { name: shift.name })} ${crew('told', { count: told })}`.trim())
      onClose()
    },
    onFail: ({ error }) => error === 'reload' && router.refresh(), // then the text below names who is told now
  })
  const expected = event.status === 'confirmed' && !shift.over ? shift.crew.filter((p) => p.active && isExpected(p)) : []
  const reached = expected.filter(isReached)
  const was = { name: shift.name, startsAt: shift.startsAt, endsAt: shift.endsAt, crew: crewNow(shift.crew) }
  return (
    <>
      {message && <Notice tone="error" className="mb-4">{failure?.error === 'reload' ? t('failedDelete') : message}</Notice>}
      <div className="grid gap-3">
        {reached.length > 0 && <p>{t('deleteTold', { names: names(reached), count: reached.length })}</p>}
        <Missed people={missedOf(expected)} />
        {!expected.length && <p>{t('deleteNobody')}</p>}
      </div>
      <Actions>
        <Button variant="danger" busy={busy} onClick={() => submit({ eventId: event.id, shiftId: shift.id, was })}>{t('delete')}</Button>
        <Button variant="quiet" onClick={onBack}>{common('keep')}</Button>
      </Actions>
    </>
  )
}

function useNames() {
  const format = useFormatter()
  return (people: Pick<CrewMember, 'name'>[]) => format.list(people.map((p) => p.name))
}

/** New times and a deleted shift are urgent, so an SMS will do (BR-17). */
const isReached = (p: CrewMember) => p.reach !== 'none'
const missedOf = (people: CrewMember[]) => people.filter((p) => !isReached(p)).map((p) => ({ name: p.name, phone: p.phone, notMine: !p.mine }))
