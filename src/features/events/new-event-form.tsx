'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, type SubmitEvent } from 'react'
import { DateTimeInput } from '@/components/date-time-input'
import { allSaved, useLeaveQuestion } from '@/components/leave'
import { Button, ButtonLink } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Panel } from '@/components/ui/page'
import { useAction } from '@/components/use-action'
import type { Team } from '@/features/teams/queries'
import { formatDateTime } from '@/lib/time'
import { createEventAction } from './actions'
import { checkDetails, focusFirstError, NotesField, PlaceFields, TeamsField, useProblemText, ZoneField } from './form-parts'
import { changeEnd, changeStart, timesOf, untouched } from './new-times'
import { readNewTimes } from './times'

type Company = { timeZone: string; prepMinutes: number; returnMinutes: number }

/** `teams`: those that can be chosen. `teamNeeded`: a manager limited to teams gives the event at least one of them. */
export function NewEventForm({ company, zones, teams, teamNeeded }: { company: Company; zones: string[]; teams: Team[]; teamNeeded: boolean }) {
  const t = useTranslations('events')
  const common = useTranslations('common')
  const router = useRouter()
  const [details, setDetails] = useState({ name: '', place: '', address: '', notes: '' })
  const [chosen, setChosen] = useState<string[]>(teamNeeded && teams.length === 1 ? [teams[0]!.id] : [])
  const [zone, setZone] = useState(company.timeZone)
  const [typed, setTyped] = useState(untouched)
  const [tried, setTried] = useState(false)
  const { submit, busy, message } = useAction(createEventAction, {
    done: t('create.done'),
    onDone: ({ id }) => {
      allSaved()
      router.push(`/events/${id}`)
    },
  })

  const times = timesOf(typed, zone, company)
  useLeaveQuestion([details, chosen, zone, times.start, times.end, typed.gear?.out, typed.gear?.back], busy)
  const { times: read, problems } = readNewTimes(times, company, new Date())
  const problem = useProblemText(problems, tried)
  const errors = tried ? checkDetails(details) : {}
  const noTeam = teamNeeded && !chosen.length

  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setTried(true)
    if (problems.length || noTeam || Object.keys(checkDetails(details)).length) return focusFirstError(e.currentTarget)
    submit({ ...details, ...times, teams: chosen })
  }
  return (
    <form noValidate onSubmit={save} className="max-w-3xl">
      <Panel className="grid gap-5">
        <PlaceFields autoFocus details={details} errors={errors} onChange={(change) => setDetails({ ...details, ...change })} />
        <div className="grid gap-5 sm:grid-cols-2">
          <DateTimeInput label={t('fields.start')} value={times.start} onChange={(start) => setTyped(changeStart(typed, start))} timeZone={zone} error={problem('start')} />
          <DateTimeInput label={t('fields.end')} value={times.end} onChange={(end) => setTyped(changeEnd(typed, end))} timeZone={zone} error={problem('end')} />
        </div>
        {times.gearOut && times.gearBack ? (
          <div className="grid gap-5 sm:grid-cols-2">
            <DateTimeInput label={t('fields.gearOut')} value={times.gearOut} onChange={(out) => setTyped({ ...typed, gear: { ...typed.gear, out } })} timeZone={zone} error={problem('gearOut')} />
            <DateTimeInput label={t('fields.gearBack')} value={times.gearBack} onChange={(back) => setTyped({ ...typed, gear: { ...typed.gear, back } })} timeZone={zone} error={problem('gearBack')} />
            <div className="sm:col-span-2"><Button variant="secondary" size="small" onClick={() => setTyped({ ...typed, gear: null })}>{t('create.gearUsual')}</Button></div>
          </div>
        ) : (
          <p className="flex flex-wrap items-center gap-x-1 text-soft">
            {!read ? t('create.gearLater') : !company.prepMinutes && !company.returnMinutes ? t('create.gearSame') : t('create.gearFrom', { out: formatDateTime(read.gearOut, zone), back: formatDateTime(read.gearBack, zone) })}
            <Button variant="secondary" size="small" className="ml-1.5 max-sm:mt-1.5 max-sm:ml-0" onClick={() => setTyped({ ...typed, gear: {} })}>{t('create.gearChange')}</Button>
          </p>
        )}
        <ZoneField timeZone={zone} zones={zones} onChange={setZone} />
        <TeamsField teams={teams} value={chosen} onChange={setChosen} needed={teamNeeded} missing={tried && noTeam} />
        <NotesField details={details} errors={errors} onChange={(change) => setDetails({ ...details, ...change })} />
        {message && <Notice tone="error">{message}</Notice>}
        <Actions className="mt-1">
          <Button type="submit" busy={busy}>{t('create.submit')}</Button>
          <ButtonLink variant="quiet" href="/events">{common('cancel')}</ButtonLink>
        </Actions>
      </Panel>
    </form>
  )
}
