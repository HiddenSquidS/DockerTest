'use client'
import { useTranslations } from 'next-intl'
import { useState, type SubmitEvent } from 'react'
import { DateTimeInput } from '@/components/date-time-input'
import Link from '@/components/link'
import { Button, ButtonLink } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Checkbox } from '@/components/ui/form'
import { Panel, SectionHeader } from '@/components/ui/page'
import type { Team } from '@/features/teams/queries'
import { writeLocalTime, type LocalTime } from '@/lib/local-time'
import { formatRange } from '@/lib/time'
import { editEventAction, tryEditAction } from './actions'
import { checkDetails, focusFirstError, NotesField, PlaceFields, TeamsField, useProblemText, type Details } from './form-parts'
import { typedRange } from './format'
import { gearIsOut, outsideGearTimes, proposeEdit, readTimes, toInput, type EventPlan } from './times'
import { TimesEffect, useSaveTimes } from './times-effect'

/** `teams`: those of the event, `choices`: those that can be chosen. Both without teams that this manager may not see. */
export function EditForm({ plan, saved, teams, choices, teamNeeded, calledOff, now: opened }: { plan: EventPlan; saved: Details; teams: string[]; choices: Team[]; teamNeeded: boolean; calledOff: boolean; now: Date }) {
  const t = useTranslations('events')
  const common = useTranslations('common')
  const zone = plan.timeZone
  const [details, setDetails] = useState(saved)
  const [chosen, setChosen] = useState(teams)
  const [typed, setTyped] = useState<{ start: LocalTime; end: LocalTime; gearOut?: LocalTime; gearBack?: LocalTime }>(() => ({
    start: writeLocalTime(new Date(plan.start), zone),
    end: writeLocalTime(new Date(plan.end), zone),
  }))
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [tried, setTried] = useState(false)
  const [now, setNow] = useState(opened)

  const { follow, ...times } = proposeEdit(plan, typed, now, left)
  const input = toInput(plan, times, zone, follow.filter((key) => !left.has(key)))
  const { changes, problems } = readTimes(plan, input, now)
  const problem = useProblemText(problems, tried)
  // A time that was emptied or is wrong is a change too: trying to save says what is missing.
  const timesChanged = Boolean(problems.length || changes.start || changes.end || changes.gearOut || changes.gearBack || changes.items.length)
  const teamChanges = { add: chosen.filter((id) => !teams.includes(id)), remove: teams.filter((id) => !chosen.includes(id)) }
  const noTeam = teamNeeded && !chosen.length
  const changed = timesChanged || teamChanges.add.length > 0 || teamChanges.remove.length > 0 || (Object.keys(saved) as (keyof Details)[]).some((key) => details[key].trim() !== saved[key])
  const errors = checkDetails(details)
  const ready = changed && !noTeam && !problems.length && !Object.keys(errors).length
  const state = useSaveTimes({
    eventId: plan.eventId,
    clock: [now, setNow],
    typed: [details, chosen, typed, [...left]],
    input: ready ? { eventId: plan.eventId, version: plan.version, ...details, ...input, teams: teamChanges } : null,
    look: tryEditAction,
    save: editEventAction,
    done: (count) => t('edit.done', { count }),
  })
  const outside = changes.gearOut || changes.gearBack ? outsideGearTimes(plan, times) : []
  const out = gearIsOut(plan, now)

  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setTried(true)
    if (!ready) return focusFirstError(e.currentTarget)
    state.submit()
  }
  const tick = (key: string, on: boolean) => setLeft((was) => new Set(on ? [...was].filter((k) => k !== key) : [...was, key]))
  const change = (c: Partial<Details>) => setDetails({ ...details, ...c })
  return (
    <form noValidate onSubmit={save} className="grid max-w-3xl gap-4 sm:gap-6">
      <Panel className="grid gap-5">
        <SectionHeader title={t('edit.details')} className="mb-0" />
        <PlaceFields details={details} errors={errors} onChange={change} />
        <TeamsField teams={choices} value={chosen} onChange={setChosen} needed={teamNeeded} missing={noTeam} />
        <NotesField details={details} errors={errors} onChange={change} />
      </Panel>
      <Panel className="grid gap-5">
        <SectionHeader title={t('edit.times')} className="mb-0">
          {!calledOff && t.rich('edit.timesText', { link: (chunks) => <Link href={`/events/${plan.eventId}/move`} className="font-medium text-blue underline underline-offset-2">{chunks}</Link> })}
        </SectionHeader>
        <div className="grid gap-5 sm:grid-cols-2">
          <DateTimeInput label={t('fields.start')} value={times.start} onChange={(start) => setTyped({ ...typed, start })} timeZone={zone} error={problem('start')} />
          <DateTimeInput label={t('fields.end')} value={times.end} onChange={(end) => setTyped({ ...typed, end })} timeZone={zone} error={problem('end')} />
          <DateTimeInput label={t('fields.gearOut')} value={times.gearOut} onChange={(gearOut) => setTyped({ ...typed, gearOut })} timeZone={zone} error={problem('gearOut')} hint={typed.gearOut ? undefined : t(out ? 'edit.out' : 'edit.follows')} />
          <DateTimeInput label={t('fields.gearBack')} value={times.gearBack} onChange={(gearBack) => setTyped({ ...typed, gearBack })} timeZone={zone} error={problem('gearBack')} hint={typed.gearBack ? undefined : t('edit.followsEnd')} />
        </div>
        {follow.length > 0 && (
          <fieldset className="border-t border-line pt-4">
            <legend className="sr-only">{t('edit.followTitle')}</legend>
            <h3 aria-hidden>{t('edit.followTitle')}</h3>
            <p className="text-soft">{t('edit.followText')}</p>
            {plan.items.filter((i) => follow.includes(i.key)).map((item) => {
              const [was, will] = [formatRange(new Date(item.from), new Date(item.to), zone), typedRange(times.items[item.key]!)]
              const wrong = problem(item.ids[0]!, 'to') ?? problem(item.ids[0]!, 'from')
              return (
                <Checkbox
                  key={item.key}
                  checked={!left.has(item.key)}
                  onChange={(e) => tick(item.key, e.target.checked)}
                  label={<span className="font-medium">{item.name}</span>}
                  hint={
                    <>
                      {will !== was && <span className="block tabular-nums text-ink">{will}</span>}
                      <span className="tabular-nums">{will === was ? t('edit.stays', { time: was }) : t('move.was', { time: was })}</span>
                      {wrong && <span className="block font-medium text-stop-ink">{wrong}</span>}
                    </>
                  }
                />
              )
            })}
          </fieldset>
        )}
        {outside.length > 0 && (
          <Notice title={t('edit.outsideTitle')}>
            {t('edit.outsideText')}
            <ul>{outside.map((i) => <li key={i.key} className="tabular-nums">{i.name}, {typedRange(times.items[i.key]!)}</li>)}</ul>
          </Notice>
        )}
      </Panel>
      {ready && <TimesEffect plan={plan} timeZone={zone} changes={changes} now={now} state={state} />}
      <Actions className="mt-0">
        <Button type="submit" busy={state.busy} disabled={state.refused || !changed}>{t(state.overlaps.length ? 'edit.anyway' : 'edit.submit')}</Button>
        <ButtonLink variant="quiet" href={`/events/${plan.eventId}`}>{common('cancel')}</ButtonLink>
      </Actions>
    </form>
  )
}
