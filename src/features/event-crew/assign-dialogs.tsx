'use client'
import { useFormatter, useTranslations } from 'next-intl'
import { useId, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useLeaveQuestion } from '@/components/leave'
import Link from '@/components/link'
import { Button } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input, SearchInput, Select } from '@/components/ui/form'
import { OwnCalendarsUnchecked, ownCalendarNote, useOwnCalendars } from '@/features/calendar/own-calendars'
import { matches } from '@/features/people/search'
import { TeamCheckboxes } from '@/features/teams/team-fields'
import { formatRange } from '@/lib/time'
import { assign } from './actions'
import { OverlapConfirm } from './overlap-confirm'
import { otherShiftText } from './overlap-text'
import { chooseTeams, firstTeams, nobody, toggle, togglePerson, type Picked } from './picked'
import type { BusyWith, Candidate, CrewShift, TeamChoice } from './queries'
import type { CrewEvent } from './shift-dialog'
import { useCrewAction } from './use-crew-action'
import { useDialog } from './use-dialog'

type PeopleProps = { event: CrewEvent; shift: CrewShift; candidates: Candidate[]; teams: TeamChoice[]; /** May add someone new to the company */ newPeople: boolean }

/** Several people for one shift, one by one or as whole teams */
export function AddPeopleButton(props: PeopleProps) {
  const { event, shift } = props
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
      <PeopleForm {...props} onClose={close} />
    </Dialog>
  )
}

function PeopleForm({ event, shift, candidates, teams, newPeople, onClose }: PeopleProps & { onClose: () => void }) {
  const t = useTranslations('crew.assign')
  const crew = useTranslations('crew')
  const format = useFormatter()
  const [search, setSearch] = useState('')
  const [onlyTeam, setOnlyTeam] = useState('')
  const [people, setPeople] = useState(nobody)
  const own = useOwnCalendars(event.id, [shift], candidates)
  const others = candidates.filter((c) => !shift.crew.some((p) => p.employeeId === c.id))
  const offered = (chosen: string[]) => teams.filter((team) => chosen.includes(team.id) || others.some((c) => c.teams.includes(team.id)))
  const [atFirst, setAtFirst] = useState(() => firstTeams(offered([]), []))
  const [everyTeam, setEveryTeam] = useState(false)
  const { picked } = people
  const count = Object.keys(picked).length
  const save = useCrewAction(assign, ({ told }) => {
    toast.success(`${t('done', { count })} ${crew('told', { count: told })}`.trim())
    onClose()
  })
  useLeaveQuestion(people, save.busy)
  if (save.overlaps) return <OverlapConfirm overlaps={save.overlaps} busy={save.busy} onAllow={save.allow} onBack={save.clear} />

  if (!others.length)
    return (
      <>
        <p>{t('noPeople')}</p>
        {newPeople && <Actions><AddPersonLink /></Actions>}
      </>
    )

  const shown = others.filter((c) => c.id in picked || (matches({ ...c, phone: c.phone?.number ?? null }, search) && (!onlyTeam || c.teams.includes(onlyTeam))))
  const withPeople = offered(people.teams)
  const newOnEvent = teams.filter((team) => people.teams.includes(team.id) && !team.onEvent)
  const clashOf = (c: Candidate) => c.busy.filter((b) => b.shiftId === shift.id).map((b) => b.other)
  const groups = [
    { title: t('noOtherShift'), people: shown.filter((c) => !clashOf(c).length) },
    { title: t('busy'), people: shown.filter((c) => clashOf(c).length) },
  ].filter((g) => g.people.length)

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.submit({ eventId: event.id, teams: people.teams, places: Object.entries(picked).map(([employeeId, duty]) => ({ shiftId: shift.id, employeeId, duty })) })
      }}
    >
      <Refusal save={save} />
      {withPeople.length > 0 && !search.trim() && ( // out of the way while searching: above a phone's keyboard there is little room
        <div className="mb-4">
          <TeamCheckboxes legend={t('teams')} hint={t('teamsHint')} teams={everyTeam ? withPeople : withPeople.filter((team) => atFirst.includes(team.id))} value={people.teams} onChange={(chosen) => setPeople((now) => chooseTeams(now, chosen, others))} />
          {(everyTeam || withPeople.some((team) => !atFirst.includes(team.id))) && (
            <Button
              size="small"
              variant="secondary"
              className="mt-1"
              aria-expanded={everyTeam}
              onClick={() => {
                setAtFirst(firstTeams(withPeople, people.teams))
                setEveryTeam(!everyTeam)
              }}
            >
              {t(everyTeam ? 'fewerTeams' : 'moreTeams', { count: withPeople.length })}
            </Button>
          )}
        </div>
      )}
      {others.length > 7 && (
        <div role="search" className="sticky -top-5 z-10 -mx-5 -mt-3 flex gap-2 bg-paper px-5 pt-4 pb-4 sm:-top-6 sm:-mx-6 sm:px-6">
          <SearchInput aria-label={t('search')} placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-0 flex-1" />
          {withPeople.length > 0 && (
            <Select aria-label={t('onlyTeam')} value={onlyTeam} onChange={(e) => setOnlyTeam(e.target.value)} className="w-36 shrink-0 sm:w-44">
              <option value="">{t('allTeams')}</option>
              {withPeople.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
            </Select>
          )}
        </div>
      )}
      <OwnCalendarsUnchecked answer={own} people={others} />
      {!groups.length && <p className="text-soft">{t(onlyTeam ? 'noMatchTeam' : 'noMatch')}</p>}
      {groups.map((group) => (
        <fieldset key={group.title} className="mb-4 min-w-0">
          <legend className="mb-1.5 font-medium">{group.title}</legend>
          <div className="divide-y divide-line border-y border-line">
            {group.people.map((c) => (
              <PickRow
                key={c.id}
                label={c.name}
                notes={[...clashOf(c).map((other, i) => <Clash key={i} other={other} event={event} />), ownCalendarNote(own, c.id, shift, event.timeZone)].filter(Boolean)}
                picked={c.id in picked}
                onToggle={() => setPeople((now) => togglePerson(now, c.id))}
                duty={picked[c.id] ?? ''}
                onDuty={(duty) => setPeople((now) => ({ ...now, picked: { ...now.picked, [c.id]: duty } }))}
                dutyLabel={t('dutyFor', { name: c.name })}
                warning={<ReachWarning person={c} />}
              />
            ))}
          </div>
        </fieldset>
      ))}
      <Footer
        event={event}
        busy={save.busy}
        disabled={!count}
        onClose={onClose}
        note={newOnEvent.length > 0 && t('teamsAdded', { teams: format.list(newOnEvent.map((team) => team.name)), count: newOnEvent.length })}
      >
        {t('submit', { count })}
      </Footer>
    </form>
  )
}

/** One person for several shifts */
export function AddPersonButton({ event, shifts, candidates }: { event: CrewEvent; shifts: CrewShift[]; candidates: Candidate[] }) {
  const t = useTranslations('crew.assign')
  const { open, onOpenChange, close } = useDialog()
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('person')} trigger={<Button size="small" variant="secondary">{t('person')}</Button>}>
      <ShiftsForm event={event} shifts={shifts} candidates={candidates} onClose={close} />
    </Dialog>
  )
}

function ShiftsForm({ event, shifts, candidates, onClose }: { event: CrewEvent; shifts: CrewShift[]; candidates: Candidate[]; onClose: () => void }) {
  const t = useTranslations('crew.assign')
  const crew = useTranslations('crew')
  const [personId, setPersonId] = useState('')
  const [picked, setPicked] = useState<Picked>({})
  const own = useOwnCalendars(event.id, shifts, candidates)
  const person = candidates.find((c) => c.id === personId)
  const count = Object.keys(picked).length
  const save = useCrewAction(assign, ({ told }) => {
    toast.success(`${t('doneShifts', { count, name: person?.name ?? '' })} ${crew('told', { count: told })}`.trim())
    onClose()
  })
  useLeaveQuestion([personId, picked], save.busy)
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
          <OwnCalendarsUnchecked answer={own} people={[person]} />
          <fieldset className="my-4 min-w-0">
            <legend className="mb-1.5 font-medium">{t('shifts')}</legend>
            <div className="divide-y divide-line border-y border-line">
              {shifts.map((s) => {
                const on = s.crew.some((c) => c.employeeId === person.id)
                const range = <span className="num">{formatRange(s.startsAt, s.endsAt, event.timeZone)}</span>
                const clashes = person.busy.filter((b) => b.shiftId === s.id)
                return (
                  <PickRow
                    key={s.id}
                    label={s.name}
                    notes={on ? [range, t('on')] : [range, ...clashes.map((b, i) => <Clash key={i} other={b.other} event={event} />), ownCalendarNote(own, person.id, s, event.timeZone)].filter(Boolean)}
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
      <label className="flex tap items-start gap-3 py-2.5 has-disabled:text-soft">
        <input type="checkbox" className="mt-[0.15em] size-[1.15em] shrink-0 accent-ink" aria-label={label} aria-describedby={notes.length ? id : undefined} checked={picked} disabled={disabled} onChange={onToggle} />
        <span className="min-w-0">
          <span className="font-medium wrap-anywhere">{label}</span>
          <span id={id} className="block text-sm text-soft">{notes.map((note, i) => <span key={i} className="block">{note}</span>)}</span>
        </span>
      </label>
      {picked && (
        <div className="grid gap-3 pb-3 pl-[calc(1.15em+0.75rem)]">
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
  return <Notice tone="warn">{t(person.reach === 'sms_only' ? 'smsOnly' : 'phoneOnly', { name, phone: phone.text.replaceAll(' ', '\u00a0') })}</Notice>
}

function Refusal({ save }: { save: { message: string | null; failure: { details?: Record<string, unknown> } | null } }) {
  if (!save.message) return null
  const { people, shift } = (save.failure?.details ?? {}) as { people?: string[]; shift?: string }
  return <Notice tone="error" className="mb-4" title={save.message}>{people?.join(', ') ?? shift}</Notice>
}

function Footer({ event, busy, disabled, onClose, note, children }: { event: CrewEvent; busy: boolean; disabled: boolean; onClose: () => void; note?: ReactNode; children: ReactNode }) {
  const t = useTranslations('crew.assign')
  const common = useTranslations('common')
  return (
    <div className="sticky -bottom-5 z-20 -mx-5 -mb-3 border-t border-line bg-paper px-5 py-4 sm:-bottom-6 sm:-mx-6 sm:px-6 short:py-2">
      <p role="status" className="text-sm">{note}</p>
      <p className="mb-3 text-sm text-soft short:hidden">{t(event.status === 'confirmed' ? 'confirmed' : 'tentative')}</p>
      <Actions className="mt-0">
        <Button type="submit" busy={busy} disabled={disabled}>{children}</Button>
        <Button variant="quiet" className="short:hidden" onClick={onClose}>{common('keep')}</Button>
      </Actions>
    </div>
  )
}

function AddPersonLink() {
  const t = useTranslations('crew.assign')
  return <Link href="/people/new" className="inline-flex tap items-center font-medium text-blue hover:underline">{t('addPerson')}</Link>
}
