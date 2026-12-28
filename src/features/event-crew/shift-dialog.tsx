'use client'
import { useFormatter, useTranslations } from 'next-intl'
import { useState, type SubmitEvent } from 'react'
import { toast } from 'sonner'
import { DateTimeInput } from '@/components/date-time-input'
import { Button } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { focusFirstError } from '@/features/events/form-parts'
import { readLocalTime, writeLocalTime, type LocalTime } from '@/lib/local-time'
import { addLocal, formatRange, localShift } from '@/lib/time'
import { addShift, changeShift, deleteShift } from './actions'
import { OverlapConfirm } from './overlap-confirm'
import type { CrewMember, CrewShift } from './queries'
import { afterTimeChange } from './time-change'
import { useCrewAction } from './use-crew-action'
import { addShiftSchema } from './schemas'
import { useDialog } from './use-dialog'

export type CrewEvent = { id: string; status: 'tentative' | 'confirmed' | 'cancelled'; timeZone: string; startsAt: Date; endsAt: Date; gearOutAt: Date; gearBackAt: Date }

export function AddShiftButton({ event, first }: { event: CrewEvent; first: boolean }) {
  const t = useTranslations('crew.shift')
  const { open, onOpenChange, close } = useDialog()
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('add')} trigger={<Button size={first ? 'normal' : 'small'} variant={first ? 'primary' : 'secondary'} className="max-sm:order-first">{t('add')}</Button>}>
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
  const [tried, setTried] = useState(false)
  const [opened] = useState(shift) // what was on screen when editing began; the page may refresh underneath

  const done = (key: 'added' | 'saved') => ({ told }: { told: number }) => {
    toast.success(`${t(key, { name })} ${crew('told', { count: told })}`.trim())
    onClose()
  }
  const add = useAction(addShift, { onDone: done('added') })
  const edit = useCrewAction(changeShift, done('saved'))
  const { busy, failure } = opened ? edit : add
  const message = opened ? edit.message : add.message

  if (edit.overlaps) return <OverlapConfirm overlaps={edit.overlaps} busy={edit.busy} onAllow={edit.allow} onBack={edit.clear} />

  const input = { eventId: event.id, name, start, end }
  const wrong = tried ? (addShiftSchema.safeParse(input).error?.issues.map((i) => i.path[0]) ?? []) : []
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setTried(true)
    if (!addShiftSchema.safeParse(input).success) focusFirstError(e.currentTarget)
    else if (opened) edit.submit({ ...input, shiftId: opened.id, was: { name: opened.name, startsAt: opened.startsAt, endsAt: opened.endsAt } })
    else add.submit(input)
  }
  /** Another start day takes the end day along, so a shift does not grow by a day unnoticed. */
  const changeStart = (next: LocalTime) => {
    const [from, to] = [start.local.slice(0, 10), next.local.slice(0, 10)]
    if (isDay(from) && isDay(to) && from !== to && isTime(end)) setEnd({ local: addLocal(end.local, localShift(`${from}T00:00`, `${to}T00:00`)) })
    setStart(next)
  }

  const times = readTimes(start, end, zone)
  const outside = times && (times.startsAt < event.gearOutAt || times.endsAt > event.gearBackAt)
  const heard = opened && times && times.endsAt > times.startsAt ? afterTimeChange(opened.crew.filter((p) => p.active), event.status === 'confirmed', opened, times) : null
  return (
    <form className="grid gap-5" noValidate onSubmit={save}>
      {message && <Notice tone="error">{failure?.error === 'reload' ? t('failedChange') : message}</Notice>}
      <Field label={t('name')} hint={first ? undefined : t('nameHint')} error={wrong.includes('name') && t('nameMissing')}>
        {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />}
      </Field>
      <DateTimeInput label={t('start')} value={start} onChange={changeStart} timeZone={zone} error={wrong.includes('start') && common('time.incomplete')} />
      <DateTimeInput label={t('end')} value={end} onChange={setEnd} timeZone={zone} error={wrong.includes('end') && common('time.incomplete')} />
      {outside && <Notice>{t('outsideHint', { range: formatRange(event.gearOutAt, event.gearBackAt, zone) })}</Notice>}
      {heard && heard.askedAgain.length + heard.told.length > 0 && (
        <Notice tone="warn">
          {heard.askedAgain.length > 0 && <p>{t('askedAgain', { names: names(heard.askedAgain) })}</p>}
          {heard.told.length > 0 && <p>{t('newTimes', { names: names(heard.told) })}</p>}
        </Notice>
      )}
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
  const { submit, busy, message } = useAction(deleteShift, {
    onDone: ({ told }) => {
      toast.success(`${t('deleted', { name: shift.name })} ${crew('told', { count: told })}`.trim())
      onClose()
    },
  })
  const expected = event.status === 'confirmed' && !shift.over ? shift.crew.filter((p) => p.askedAt && p.response !== 'declined') : []
  return (
    <>
      {message && <Notice tone="error" className="mb-4">{message}</Notice>}
      <p>{expected.length ? t('deleteTold', { names: names(expected), count: expected.length }) : t('deleteNobody')}</p>
      <Actions>
        <Button variant="danger" busy={busy} onClick={() => submit({ eventId: event.id, shiftId: shift.id })}>{t('delete')}</Button>
        <Button variant="quiet" onClick={onBack}>{common('keep')}</Button>
      </Actions>
    </>
  )
}

function useNames() {
  const format = useFormatter()
  return (people: Pick<CrewMember, 'name'>[]) => format.list(people.map((p) => p.name))
}

const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && Number(text.slice(0, 4)) > 1999
const isTime = (value: LocalTime) => isDay(value.local.slice(0, 10)) && value.local.length === 16

function readTimes(start: LocalTime, end: LocalTime, zone: string) {
  try {
    return { startsAt: readLocalTime(start, zone), endsAt: readLocalTime(end, zone) }
  } catch {
    return null // still being typed
  }
}
