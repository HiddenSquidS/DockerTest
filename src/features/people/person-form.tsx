'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslations } from 'next-intl'
import { useMemo } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import type { useAction } from '@/components/use-action'
import type { Team } from '@/features/teams/queries'
import { TeamCheckboxes } from '@/features/teams/team-fields'
import { personFormSchema, type PersonInput, type PersonValues } from './schemas'
import { useProblems } from './use-problems'

/** For a new person and for changing one. `emailHint` says what a new address does to their invitation or login, or with `emailLocked` why it cannot change. `another` saves and starts the next. */
export function PersonForm({ values, teams, limited, country, canSetRole, inactive, emailHint, emailLocked, submitLabel, action, another, autoFocus, cancel }: {
  values: PersonValues
  /** The teams to choose from */
  teams: Team[]
  /** The one who fills this in sees only their teams, so this person needs one of them. */
  limited: boolean
  /** Of the company, for phone numbers without a country code */
  country: string
  canSetRole: boolean
  inactive?: boolean
  emailHint?: React.ReactNode
  emailLocked?: boolean
  submitLabel: string
  action: Pick<ReturnType<typeof useAction<PersonInput, unknown>>, 'submit' | 'busy' | 'message'>
  another?: { label: string; submit: (input: PersonInput) => void }
  autoFocus?: boolean
  cancel?: React.ReactNode
}) {
  const t = useTranslations('people.form')
  const common = useTranslations('common')
  const problems = useProblems()
  const errorText = useTranslations('errors')
  // Someone whose last team has gone sees nothing already; that must not stand in the way of a new phone number.
  const sawNothing = values.seesOnlyTeams && !values.teams.chosen.length
  const schema = useMemo(() => personFormSchema(country, (input) => limited || (input.role === 'manager' && input.seesOnlyTeams && !sawNothing)), [country, limited, sawNothing])
  const { register, handleSubmit, control, formState: { errors, isDirty } } = useForm<PersonValues>({ defaultValues: values, resolver: zodResolver(schema) })
  useLeaveQuestion(isDirty, action.busy)
  const [role, seesOnlyTeams] = useWatch({ control, name: ['role', 'seesOnlyTeams'] })
  const problem = (field: 'fullName' | 'email' | 'phone' | 'notes') => problems(errors[field]?.message)
  // The teams offered now: one that has gone since the form was opened is no longer among them.
  const offered = teams.map((team) => team.id)
  const send = (submit: (input: PersonInput) => void) =>
    handleSubmit(({ teams: picked, ...input }) => submit({ ...input, teams: { shown: offered, chosen: picked.chosen.filter((id) => offered.includes(id)) } }))
  return (
    <form method="post" noValidate onSubmit={send(action.submit)} className="grid gap-5">
      {action.message && <Notice tone="error">{action.message}</Notice>}
      <Field label={t('name')} error={problem('fullName')}>{(p) => <Input {...p} {...register('fullName')} autoComplete="off" autoFocus={autoFocus} />}</Field>
      {canSetRole && (
        <Field label={t('role')} hint={t(`roleHint.${role}`)}>
          {(p) => (
            <Select {...p} {...register('role')}>
              {(['employee', 'manager', 'owner'] as const).map((r) => <option key={r} value={r}>{common(`role.${r}`)}</option>)}
            </Select>
          )}
        </Field>
      )}
      {canSetRole && role === 'manager' && (
        <Controller
          control={control}
          name="seesOnlyTeams"
          render={({ field }) => (
            <Field label={t('sees')} hint={t(!teams.length ? 'seesNoTeams' : field.value ? 'seesHint.teams' : 'seesHint.all')}>
              {(p) => (
                <Select {...p} ref={field.ref} value={field.value ? 'teams' : 'all'} onBlur={field.onBlur} onChange={(e) => field.onChange(e.target.value === 'teams')}>
                  <option value="all">{t('seesAll')}</option>
                  <option value="teams" disabled={!teams.length && !field.value}>{t('seesTeams')}</option>
                </Select>
              )}
            </Field>
          )}
        />
      )}
      {teams.length > 0 && (
        <Controller
          control={control}
          name="teams"
          render={({ field }) => (
            // After a mistake the form puts the cursor into the first field that has one.
            <div ref={(el) => field.ref(el && { focus: () => el.querySelector('input')?.focus() })}>
              <TeamCheckboxes
                legend={<>{t('teams')} {!limited && !(role === 'manager' && seesOnlyTeams) && <span className="font-normal text-soft">({common('optional')})</span>}</>}
                hint={limited ? t(another ? 'teamsLimitedNew' : 'teamsLimited') : role === 'manager' && seesOnlyTeams ? t('teamsSeen') : undefined}
                teams={teams}
                value={field.value.chosen}
                disabled={inactive ? (teamId) => !values.teams.chosen.includes(teamId) : undefined}
                onChange={(chosen) => field.onChange({ shown: offered, chosen })}
                error={errors.teams && errorText('team_needed')}
              />
            </div>
          )}
        />
      )}
      <Field label={t('phone')} optional={common('optional')} hint={t('phoneHint')} error={problem('phone')}>
        {(p) => <Input {...p} {...register('phone')} type="tel" autoComplete="off" />}
      </Field>
      <Field label={t('email')} optional={common('optional')} hint={emailHint ?? t('emailHint')} error={problem('email')}>
        {(p) => <Input {...p} {...register('email')} type="email" autoComplete="off" readOnly={emailLocked} className={emailLocked ? 'bg-floor' : undefined} />}
      </Field>
      <Field label={t('notes')} optional={common('optional')} hint={t('notesHint')} error={problem('notes')}>{(p) => <Textarea {...p} {...register('notes')} />}</Field>
      <Actions className="mt-1">
        <Button type="submit" busy={action.busy}>{submitLabel}</Button>
        {another && <Button variant="secondary" busy={action.busy} onClick={send(another.submit)}>{another.label}</Button>}
        {cancel}
      </Actions>
    </form>
  )
}
