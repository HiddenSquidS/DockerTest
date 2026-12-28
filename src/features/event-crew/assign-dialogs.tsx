'use client'
import { useTranslations } from 'next-intl'
import { useId, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import Link from '@/components/link'
import { Button } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/form'
import { formatRange } from '@/lib/time'
import { assign } from './actions'
import { OverlapConfirm } from './overlap-confirm'
import { otherShiftText } from './overlap-text'
import type { BusyWith, Candidate, CrewShift } from './queries'
import type { CrewEvent } from './shift-dialog'
import { useCrewAction } from './use-crew-action'
import { useDialog } from './use-dialog'

type Picked = Record<string, string> // id to job

function toggle(picked: Picked, id: string): Picked {
  const { [id]: was, ...rest } = picked
  return was === undefined ? { ...rest, [id]: '' } : rest
}

/** Several people for one shift */
export function AddPeopleButton({ event, shift, candidates }: { event: CrewEvent; shift: CrewShift; candidates: Candidate[] }) {
  const t = useTranslations('crew.assign')
  const { open, onOpenChange, close } = useDialog()
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('peopleTo', { name: shift.name })}
      description={formatRange(shift.startsAt, shift.endsAt, event.timeZone)}
      trigger={<Button size="small" variant="secondary" aria-label={t('peopleTo', { name: shift.name })}>{t('people')}</Button>}
    >
      <PeopleForm event={event} shift={shift} candidates={candidates} onClose={close} />
    </Dialog>
  )
}

function PeopleForm({ event, shift, candidates, onClose }: { event: CrewEvent; shift: CrewShift; candidates: Candidate[]; onClose: () => void }) {
  const t = useTranslations('crew.assign')
  const crew = useTranslations('crew')
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<Picked>({})
  const count = Object.keys(picked).length
  const save = useCrewAction(assign, ({ told }) => {
    toast.success(`${t('done', { count })} ${crew('told', { count: told })}`.trim())
    onClose()
  })
  if (save.overlaps) return <OverlapConfirm overlaps={save.overlaps} busy={save.busy} onAllow={save.allow} onBack={save.clear} />

  const others = candidates.filter((c) => !shift.crew.some((p) => p.employeeId === c.id))
  if (!others.length)
    return (
      <>
        <p>{t('noPeople')}</p>
        <Actions><AddPersonLink /></Actions>
      </>
    )

  const wanted = search.trim().toLocaleLowerCase()
  const shown = others.filter((c) => c.id in picked || c.name.toLocaleLowerCase().includes(wanted))
  const clashOf = (c: Candidate) => c.busy.filter((b) => b.shiftId === shift.id).map((b) => b.other)
  const groups = [
    { title: t('allFree'), people: shown.filter((c) => !clashOf(c).length) },
    { title: t('busy'), people: shown.filter((c) => clashOf(c).length) },
  ].filter((g) => g.people.length)

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.submit({ eventId: event.id, places: Object.entries(picked).map(([employeeId, duty]) => ({ shiftId: shift.id, employeeId, duty })) })
      }}
    >
      <Refusal save={save} />
      {others.length > 7 && <div className="sticky top-0 z-10 -mx-5 bg-paper px-5 pt-1 sm:-mx-6 sm:px-6"><Input type="search" aria-label={t('search')} placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} className="mb-4" /></div>}
      {!groups.length && <p className="text-soft">{t('noMatch')}</p>}
      {groups.map((group) => (
        <fieldset key={group.title} className="mb-4">
          <legend className="font-condensed text-lg font-semibold">{group.title}</legend>
          <div className="divide-y divide-line border-y border-line">
            {group.people.map((c) => (
              <PickRow
                key={c.id}
                label={c.name}
                notes={clashOf(c).map((other) => <Clash key={`${other.eventId}${other.name}`} other={other} event={event} />)}
                picked={c.id in picked}
                onToggle={() => setPicked((p) => toggle(p, c.id))}
                duty={picked[c.id] ?? ''}
                onDuty={(duty) => setPicked((p) => ({ ...p, [c.id]: duty }))}
                dutyLabel={t('dutyFor', { name: c.name })}
                warning={<ReachWarning person={c} />}
              />
            ))}
          </div>
        </fieldset>
      ))}
      <Footer event={event} busy={save.busy} disabled={!count} onClose={onClose}>{t('submit', { count })}</Footer>
    </form>
  )
}

/** One person for several shifts */
export function AddPersonButton({ event, shifts, candidates }: { event: CrewEvent; shifts: CrewShift[]; candidates: Candidate[] }) {
  const t = useTranslations('crew.assign')
  const { open, onOpenChange, close } = useDialog()
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('person')} trigger={<Button size="small" variant="quiet" className="max-sm:-ml-3">{t('person')}</Button>}>
      <ShiftsForm event={event} shifts={shifts} candidates={candidates} onClose={close} />
    </Dialog>
  )
}

function ShiftsForm({ event, shifts, candidates, onClose }: { event: CrewEvent; shifts: CrewShift[]; candidates: Candidate[]; onClose: () => void }) {
  const t = useTranslations('crew.assign')
  const crew = useTranslations('crew')
  const [personId, setPersonId] = useState('')
  const [picked, setPicked] = useState<Picked>({})
  const person = candidates.find((c) => c.id === personId)
  const count = Object.keys(picked).length
  const save = useCrewAction(assign, ({ told }) => {
    toast.success(`${t('doneShifts', { count, name: person?.name ?? '' })} ${crew('told', { count: told })}`.trim())
    onClose()
  })
  if (save.overlaps) return <OverlapConfirm overlaps={save.overlaps} busy={save.busy} onAllow={save.allow} onBack={save.clear} />
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.submit({ eventId: event.id, places: Object.entries(picked).map(([shiftId, duty]) => ({ shiftId, employeeId: personId, duty })) })
      }}
    >
      <Refusal save={save} />
      <Field label={t('who')} className="mb-5">
        {(p) => (
          <Select
            {...p}
            value={personId}
            onChange={(e) => {
              setPersonId(e.target.value)
              setPicked({})
            }}
          >
            <option value="">{t('choose')}</option>
            {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}
      </Field>
      {person && (
        <>
          <ReachWarning person={person} />
          <fieldset className="my-4">
            <legend className="font-condensed text-lg font-semibold">{t('shifts')}</legend>
            <div className="divide-y divide-line border-y border-line">
              {shifts.map((s) => {
                const on = s.crew.some((c) => c.employeeId === person.id)
                const range = <span className="num font-condensed">{formatRange(s.startsAt, s.endsAt, event.timeZone)}</span>
                const clashes = person.busy.filter((b) => b.shiftId === s.id)
                return (
                  <PickRow
                    key={s.id}
                    label={s.name}
                    notes={on ? [range, t('on')] : [range, ...clashes.map((b) => <Clash key={`${b.other.eventId}${b.other.name}`} other={b.other} event={event} />)]}
                    disabled={on}
                    picked={s.id in picked}
                    onToggle={() => setPicked((p) => toggle(p, s.id))}
                    duty={picked[s.id] ?? ''}
                    onDuty={(duty) => setPicked((p) => ({ ...p, [s.id]: duty }))}
                    dutyLabel={t('dutyOn', { name: s.name })}
                  />
                )
              })}
            </div>
          </fieldset>
        </>
      )}
      <Footer event={event} busy={save.busy} disabled={!count} onClose={onClose}>{t('submitShifts', { count })}</Footer>
    </form>
  )
}

/** A line to tick; once ticked it asks for the job. */
function PickRow({ label, notes, picked, disabled, onToggle, duty, onDuty, dutyLabel, warning }: {
  label: string
  notes: ReactNode[]
  picked: boolean
  disabled?: boolean
  onToggle: () => void
  duty: string
  onDuty: (duty: string) => void
  dutyLabel: string
  warning?: ReactNode
}) {
  const t = useTranslations('crew.assign')
  const id = useId()
  return (
    <div>
      <label className="flex min-h-11 items-start gap-3 py-2.5 has-disabled:text-soft">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-congo" aria-label={label} aria-describedby={notes.length ? id : undefined} checked={picked} disabled={disabled} onChange={onToggle} />
        <span className="min-w-0">
          <span className="font-medium">{label}</span>
          <span id={id} className="block text-base text-soft">{notes.map((note, i) => <span key={i} className="block">{note}</span>)}</span>
        </span>
      </label>
      {picked && (
        <div className="grid gap-3 pb-3 pl-8">
          <Input aria-label={dutyLabel} placeholder={`${t('duty')}. ${t('dutyHint')}`} value={duty} maxLength={60} onChange={(e) => onDuty(e.target.value)} />
          {warning}
        </div>
      )}
    </div>
  )
}

function Clash({ other, event }: { other: BusyWith; event: CrewEvent }) {
  const t = useTranslations('crew')
  return <span className="font-medium text-wait-ink">{t('assign.clash', { other: otherShiftText(t, other, other.eventId === event.id, event.timeZone) })}</span>
}

function ReachWarning({ person }: { person: Candidate }) {
  const t = useTranslations('crew.assign')
  if (person.reach === 'normal') return null
  const { name, phone } = person
  if (!phone) return <Notice tone="warn">{t('noReach', { name })}</Notice>
  return <Notice tone="warn">{t(person.reach === 'sms_only' ? 'smsOnly' : 'phoneOnly', { name, phone: phone.text })}</Notice>
}

function Refusal({ save }: { save: { message: string | null; failure: { details?: Record<string, unknown> } | null } }) {
  if (!save.message) return null
  const { people, shift } = (save.failure?.details ?? {}) as { people?: string[]; shift?: string }
  return <Notice tone="error" className="mb-4" title={save.message}>{people?.join(', ') ?? shift}</Notice>
}

function Footer({ event, busy, disabled, onClose, children }: { event: CrewEvent; busy: boolean; disabled: boolean; onClose: () => void; children: ReactNode }) {
  const t = useTranslations('crew.assign')
  const common = useTranslations('common')
  return (
    <div className="sticky -bottom-5 -mx-5 -mb-3 border-t border-line bg-paper px-5 py-4 sm:-bottom-6 sm:-mx-6 sm:px-6 short:py-2">
      <p className="mb-3 text-base text-soft short:hidden">{t(event.status === 'confirmed' ? 'confirmed' : 'tentative')}</p>
      <Actions className="mt-0">
        <Button type="submit" busy={busy} disabled={disabled}>{children}</Button>
        <Button variant="quiet" className="short:hidden" onClick={onClose}>{common('keep')}</Button>
      </Actions>
    </div>
  )
}

function AddPersonLink() {
  const t = useTranslations('crew.assign')
  return <Link href="/people/new" className="inline-flex min-h-11 items-center font-semibold text-congo hover:underline">{t('addPerson')}</Link>
}
