import { useTranslations } from 'next-intl'
import { useId, type ReactNode } from 'react'
import { Tag } from '@/components/ui/feedback'
import { Checkbox } from '@/components/ui/form'
import type { Team } from './queries'

/** The teams of a person or an event. Without the dot of a state, because a team is none. */
export function TeamTags({ teams }: { teams: Team[] }) {
  const t = useTranslations('teams')
  if (teams.length === 0) return null
  return (
    <ul aria-label={t('title')} className="flex min-w-0 flex-wrap gap-1.5">
      {teams.map((team) => (
        <li key={team.id} className="flex max-w-full"><Tag className="max-w-full wrap-anywhere whitespace-normal before:hidden">{team.name}</Tag></li>
      ))}
    </ul>
  )
}

export function TeamCheckboxes({ legend, hint, teams, value, onChange, error, disabled }: {
  legend: ReactNode
  hint?: ReactNode
  teams: Team[]
  value: string[]
  onChange: (ids: string[]) => void
  error?: ReactNode
  disabled?: (teamId: string) => boolean
}) {
  const id = useId()
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  return (
    <fieldset aria-describedby={described} className="min-w-0">
      <legend className="font-medium">{legend}</legend>
      {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-soft">{hint}</p>}
      <div className="mt-1 grid gap-x-6 sm:grid-cols-2">
        {teams.map((team) => (
          <Checkbox
            key={team.id}
            label={<span className="wrap-anywhere">{team.name}</span>}
            checked={value.includes(team.id)}
            disabled={disabled?.(team.id)}
            onChange={(e) => onChange(e.target.checked ? [...value, team.id] : value.filter((v) => v !== team.id))}
          />
        ))}
      </div>
      {error && <p id={`${id}-error`} className="mt-1 text-sm font-medium text-stop-ink">{error}</p>}
    </fieldset>
  )
}
