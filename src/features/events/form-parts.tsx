'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import type { Team } from '@/features/teams/queries'
import { TeamCheckboxes } from '@/features/teams/team-fields'
import type { Problem } from './times'
import { readProblem } from '@/lib/text'
import { detailsSchema } from './schemas'

export type Details = { name: string; place: string; address: string; notes: string }

/** Text for what is wrong with a time. An empty time, or an open question about it, is only marked after trying to save. */
export function useProblemText(problems: Problem[], tried: boolean) {
  const t = useTranslations('events.fields')
  const errors = useTranslations('errors')
  return (key: string, side?: Problem['side']) => {
    const problem = problems.find((p) => p.key === key && p.side === side)
    if (!problem || problem.code === 'local_time_missing') return undefined // the field itself says that it does not exist
    if (!tried && (problem.code === 'invalid' || problem.code === 'local_time_twice')) return undefined
    if (problem.code === 'invalid') return t('timeMissing')
    if (problem.code === 'event_times_order') return t(`order.${problem.key as 'end' | 'gearOut' | 'gearBack'}`)
    return errors(problem.code)
  }
}

/** What is wrong with a text, as the schema names it */
export type DetailErrors = Partial<Record<keyof Details, string>>
export function checkDetails(details: Details): DetailErrors {
  const checked = detailsSchema.safeParse(details)
  return checked.success ? {} : Object.fromEntries(checked.error.issues.map((i) => [i.path[0], i.message]))
}

/** Text for what is wrong with a name, a place or notes */
export function useDetailError() {
  const t = useTranslations('events.fields')
  return (problem: string | undefined) => {
    if (!problem) return undefined
    const { key, max } = readProblem(problem)
    return t(key as Parameters<typeof t>[0], { max })
  }
}

/** After a refused save: to the first field that is marked, once it is marked. */
export const focusFirstError = (form: HTMLFormElement) => requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid] input')?.focus())

type DetailProps = { details: Details; errors: DetailErrors; onChange: (change: Partial<Details>) => void; autoFocus?: boolean }

export function PlaceFields({ details, errors, onChange, autoFocus }: DetailProps) {
  const t = useTranslations('events.fields')
  const common = useTranslations('common')
  const text = useDetailError()
  const error = (key: keyof Details) => text(errors[key])
  return (
    <>
      <Field label={t('name')} error={error('name')}>{(p) => <Input {...p} autoFocus={autoFocus} value={details.name} onChange={(e) => onChange({ name: e.target.value })} />}</Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t('place')} hint={t('placeHint')} error={error('place')}>{(p) => <Input {...p} value={details.place} onChange={(e) => onChange({ place: e.target.value })} />}</Field>
        <Field label={t('address')} hint={t('addressHint')} optional={common('optional')} error={error('address')}>
          {(p) => <Input {...p} value={details.address} onChange={(e) => onChange({ address: e.target.value })} />}
        </Field>
      </div>
    </>
  )
}

/** Which teams work on the event (FR-TEAM-2). Not there in a company without teams. */
export function TeamsField({ teams, value, onChange, needed, missing }: { teams: Team[]; value: string[]; onChange: (ids: string[]) => void; needed: boolean; missing: boolean }) {
  const t = useTranslations('events.fields')
  const errors = useTranslations('errors')
  const common = useTranslations('common')
  if (!teams.length) return null
  return (
    <div data-invalid={missing || undefined}>
      <TeamCheckboxes legend={<>{t('teams')} {!needed && <span className="font-normal text-soft">({common('optional')})</span>}</>} hint={t(needed ? 'teamsNeededHint' : 'teamsHint')} teams={teams} value={value} onChange={onChange} error={missing && errors('team_needed')} />
    </div>
  )
}

export function NotesField({ details, errors, onChange }: DetailProps) {
  const t = useTranslations('events.fields')
  const common = useTranslations('common')
  const text = useDetailError()
  return (
    <Field label={t('notes')} hint={t('notesHint')} optional={common('optional')} error={text(errors.notes)}>
      {(p) => <Textarea {...p} rows={4} value={details.notes} onChange={(e) => onChange({ notes: e.target.value })} />}
    </Field>
  )
}

/** Says whose clock the times are on; the list of zones stays out of the way until asked for. */
export function ZoneField({ timeZone, zones, onChange, hint }: { timeZone: string; zones: string[]; onChange: (timeZone: string) => void; hint?: string }) {
  const t = useTranslations('events')
  const [open, setOpen] = useState(false)
  const nice = (zone: string) => zone.replaceAll('_', ' ')
  if (!open)
    return (
      <p className="flex flex-wrap items-center gap-x-1 text-soft">
        {t('zone.is', { zone: nice(timeZone) })}
        <Button variant="secondary" size="small" className="ml-1.5 max-sm:mt-1.5 max-sm:ml-0" onClick={() => setOpen(true)}>{t('zone.change')}</Button>
      </p>
    )
  return (
    <Field label={t('fields.timeZone')} hint={hint} className="sm:max-w-sm">
      {(p) => (
        <Select {...p} autoFocus value={timeZone} onChange={(e) => onChange(e.target.value)}>
          {(zones.includes(timeZone) ? zones : [timeZone, ...zones]).map((zone) => <option key={zone} value={zone}>{nice(zone)}</option>)}
        </Select>
      )}
    </Field>
  )
}
