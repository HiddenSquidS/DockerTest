'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'
import { allSaved } from '@/components/leave'
import { ButtonLink } from '@/components/ui/button'
import { useAction } from '@/components/use-action'
import type { Team } from '@/features/teams/queries'
import { createPerson } from './actions'
import { PersonForm } from './person-form'
import type { PersonInput, PersonValues } from './schemas'

export function NewPerson({ canSetRole, country, teams, limited }: { canSetRole: boolean; country: string; teams: Team[]; limited: boolean }) {
  const t = useTranslations('people.form')
  const common = useTranslations('common')
  const router = useRouter()
  const [form, setForm] = useState<{ nr: number } & Pick<PersonValues, 'role' | 'seesOnlyTeams' | 'teams'>>({
    nr: 1, role: 'employee', seesOnlyTeams: false,
    teams: { shown: [], chosen: limited && teams.length === 1 ? [teams[0]!.id] : [] }, // no question if there is one answer
  })
  const create = useAction(async ({ another, ...input }: PersonInput & { another?: boolean }) => {
    const result = await createPerson(input)
    if (!result.ok) return result
    toast.success(t('added', { name: input.fullName }))
    return { ok: true, data: { ...result.data, next: another ? input : null } }
  }, {
    onDone: ({ id, next }) => {
      if (next) return setForm({ nr: form.nr + 1, role: next.role, seesOnlyTeams: next.seesOnlyTeams ?? false, teams: next.teams ?? form.teams })
      allSaved()
      router.push(`/people/${id}`)
    },
    onFail: ({ error }) => {
      if (error === 'not_found') router.refresh() // a team has gone meanwhile: offers those there are now
    },
  })
  return (
    <PersonForm
      key={form.nr} // an empty form for the next person, often of the same team, with the cursor in the name
      values={{ fullName: '', email: '', phone: '', notes: '', role: form.role, seesOnlyTeams: form.seesOnlyTeams, teams: form.teams }}
      teams={teams}
      limited={limited}
      country={country}
      canSetRole={canSetRole}
      submitLabel={t('create')}
      action={create}
      another={{ label: t('createAnother'), submit: (input) => create.submit({ ...input, another: true }) }}
      autoFocus
      cancel={<ButtonLink variant="quiet" href="/people">{common('cancel')}</ButtonLink>}
    />
  )
}
