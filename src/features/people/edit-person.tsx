'use client'
import { Pencil } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useAction } from '@/components/use-action'
import type { Team } from '@/features/teams/queries'
import { formatPhone } from '@/lib/phone'
import { editPerson } from './actions'
import { PersonForm } from './person-form'
import type { Person } from './queries'
import type { PersonInput } from './schemas'

export function EditPerson({ person, canSetRole, teams, limited }: { person: Person; canSetRole: boolean; teams: Team[]; limited: boolean }) {
  const t = useTranslations('people.form')
  const common = useTranslations('common')
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const edit = useAction((input: PersonInput) => editPerson({ id: person.id, ...input }), { done: common('saved'), onDone: () => setOpen(false), onFail })
  function onFail({ error }: { error: string }) {
    if (error === 'not_found') router.refresh() // a team has gone meanwhile: offers those there are now
  }
  const change = (next: boolean) => {
    edit.clear()
    setOpen(next)
  }
  return (
    <Dialog open={open} onOpenChange={change} title={t('editTitle')} trigger={<Button variant="secondary"><Pencil aria-hidden />{common('edit')}</Button>}>
      <PersonForm
        values={{ fullName: person.name, role: person.role, email: person.email ?? '', phone: person.phone ? formatPhone(person.phone) : '', notes: person.notes ?? '', seesOnlyTeams: person.sees_only_teams, teams: { shown: [], chosen: person.teams.map((team) => team.id) } }}
        teams={teams}
        limited={limited}
        country={person.company_country}
        canSetRole={canSetRole}
        emailHint={person.sign_in_by_others ? t('emailByOthers') : person.login === 'invited' ? t('emailInvited') : person.login_email ? t('emailActive', { email: person.login_email }) : undefined}
        emailLocked={person.sign_in_by_others}
        submitLabel={common('save')}
        action={edit}
        cancel={<Button variant="quiet" onClick={() => change(false)}>{common('keep')}</Button>}
      />
    </Dialog>
  )
}
