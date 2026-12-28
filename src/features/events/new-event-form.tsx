'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, type SubmitEvent } from 'react'
import { DateTimeInput } from '@/components/date-time-input'
import { Button, ButtonLink } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Panel } from '@/components/ui/page'
import { useAction } from '@/components/use-action'
import type { Team } from '@/features/teams/queries'
import { writeLocalTime, type LocalTime } from '@/lib/local-time'
import { formatDateTime } from '@/lib/time'
import { createEventAction } from './actions'
import { checkDetails, focusFirstError, NotesField, PlaceFields, TeamsField, useProblemText, ZoneField } from './form-parts'
import { moveAlong, readNewTimes, type NewTimes } from './times'

type Company = { timeZone: string; prepMinutes: number; returnMinutes: number }

const complete = (at: LocalTime) => at.local.length === 16
// Most jobs are an evening of three hours. Only the date is left to choose.
const usualStart = { local: 'T20:00' }
const usualEnd = { local: 'T23:00' }

/** `teams`: those that can be chosen. `teamNeeded`: a manager limited to teams gives the event at least one of them. */
export function NewEventForm({ company, zones, teams, teamNeeded }: { company: Company; zones: string[]; teams: Team[]; teamNeeded: boolean }) {
  const t = useTranslations('events')
  const common = useTranslations('common')
  const router = useRouter()
  const [details, setDetails] = useState({ name: '', place: '', address: '', notes: '' })
  const [chosen, setChosen] = useState<string[]>(teamNeeded && teams.length === 1 ? [teams[0]!.id] : [])
  const [times, setTimes] = useState<NewTimes>({ timeZone: company.timeZone, start: usualStart, end: usualEnd, gearOut: null, gearBack: null })
  const [lastStart, setLastStart] = useState<LocalTime | null>(null)
  const [tried, setTried] = useState(false)
  const { submit, busy, message } = useAction(createEventAction, { done: t('create.done'), onDone: ({ id }) => router.push(`/events/${id}`) })

  const now = new Date()
  const { times: read, problems } = readNewTimes(times, company, now)
  const problem = useProblemText(problems, tried)
  const errors = tried ? checkDetails(details) : {}
  const noTeam = teamNeeded && !chosen.length

  const changeStart = (start: LocalTime) => {
    if (!complete(start)) return setTimes({ ...times, start })
    const from = lastStart ?? { local: `${start.local.slice(0, 10)}T20:00` }
    const along = (at: LocalTime) => moveAlong(at, from, start)
    const end = complete(times.end) ? (lastStart ? along(times.end) : times.end) : along({ local: `${start.local.slice(0, 10)}${times.end.local.slice(-6)}` })
    setTimes({ ...times, start, end, gearOut: times.gearOut && along(times.gearOut), gearBack: times.gearBack && along(times.gearBack) })
    setLastStart(start)
  }
  const changeEnd = (end: LocalTime) => setTimes({ ...times, end, gearBack: times.gearBack && moveAlong(times.gearBack, times.end, end) })
  const setGear = () => {
    const usual = readNewTimes({ ...times, gearOut: null, gearBack: null }, company, now).times
    const write = (at: Date | undefined, otherwise: LocalTime) => (at ? writeLocalTime(at, times.timeZone) : otherwise)
    setTimes({ ...times, gearOut: write(usual?.gearOut, times.start), gearBack: write(usual?.gearBack, times.end) })
  }
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setTried(true)
    if (problems.length || noTeam || Object.keys(checkDetails(details)).length) return focusFirstError(e.currentTarget)
    submit({ ...details, ...times, teams: chosen })
  }
  const zone = times.timeZone
  return (
    <form noValidate onSubmit={save} className="max-w-3xl">
      <Panel className="grid gap-5">
        <PlaceFields autoFocus details={details} errors={errors} onChange={(change) => setDetails({ ...details, ...change })} />
        <div className="grid gap-5 sm:grid-cols-2">
          <DateTimeInput label={t('fields.start')} value={times.start} onChange={changeStart} timeZone={zone} error={problem('start')} />
          <DateTimeInput label={t('fields.end')} value={times.end} onChange={changeEnd} timeZone={zone} error={problem('end')} />
        </div>
        {times.gearOut && times.gearBack ? (
          <div className="grid gap-5 sm:grid-cols-2">
            <DateTimeInput label={t('fields.gearOut')} value={times.gearOut} onChange={(gearOut) => setTimes({ ...times, gearOut })} timeZone={zone} error={problem('gearOut')} />
            <DateTimeInput label={t('fields.gearBack')} value={times.gearBack} onChange={(gearBack) => setTimes({ ...times, gearBack })} timeZone={zone} error={problem('gearBack')} />
            <div className="sm:col-span-2"><Button variant="secondary" size="small" onClick={() => setTimes({ ...times, gearOut: null, gearBack: null })}>{t('create.gearUsual')}</Button></div>
          </div>
        ) : (
          <p className="flex flex-wrap items-center gap-x-1 text-soft">
            {!read ? t('create.gearLater') : !company.prepMinutes && !company.returnMinutes ? t('create.gearSame') : t('create.gearFrom', { out: formatDateTime(read.gearOut, zone), back: formatDateTime(read.gearBack, zone) })}
            <Button variant="secondary" size="small" className="ml-1.5 max-sm:mt-1.5 max-sm:ml-0" onClick={setGear}>{t('create.gearChange')}</Button>
          </p>
        )}
        <ZoneField timeZone={zone} zones={zones} onChange={(timeZone) => setTimes({ ...times, timeZone })} />
        <TeamsField teams={teams} value={chosen} onChange={setChosen} needed={teamNeeded} missing={tried && noTeam} />
        <NotesField details={details} errors={errors} onChange={(change) => setDetails({ ...details, ...change })} />
      </Panel>
      {message && <Notice tone="error" className="mt-4">{message}</Notice>}
      <Actions>
        <Button type="submit" busy={busy}>{t('create.submit')}</Button>
        <ButtonLink variant="quiet" href="/events">{common('cancel')}</ButtonLink>
      </Actions>
    </form>
  )
}
