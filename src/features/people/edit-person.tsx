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
import type { PersonInput, SavedPerson } from './schemas'

/** Everything the form changes, as it is saved */
const savedOf = (p: Person): SavedPerson => ({ fullName: p.name, role: p.role, email: p.email, phone: p.phone, notes: p.notes, seesOnlyTeams: p.sees_only_teams, teams: p.teams.map((team) => team.id) })

export function EditPerson({ person, canSetRole, teams, limited }: { person: Person; canSetRole: boolean; teams: Team[]; limited: boolean }) {
  const t = useTranslations('people.form')
  const common = useTranslations('common')
  const router = useRouter()
  // What was saved here a moment ago, until the page brings the person as they are now.
  const [saved, setSaved] = useState<{ before: Person; values: SavedPerson } | null>(null)
  const now = saved?.before === person ? saved.values : savedOf(person)
  const [was, setWas] = useState(now) // what the form was opened with
  const [open, setOpen] = useState(false)
  const edit = useAction((input: PersonInput) => editPerson({ id: person.id, was, ...input }), {
    done: common('saved'),
    onDone: (values) => {
      setSaved({ before: person, values })
      setOpen(false)
    },
    onFail,
  })
  function onFail({ error }: { error: string }) {
    if (error === 'not_found') router.refresh() // a team has gone meanwhile: offers those there are now
  }
  const change = (next: boolean) => {
    edit.clear()
    if (next) setWas(now)
    setOpen(next)
  }
  return (
    <Dialog open={open} onOpenChange={change} title={t('editTitle')} trigger={<Button variant="secondary"><Pencil aria-hidden />{common('edit')}</Button>}>
      <PersonForm
        values={{ ...was, email: was.email ?? '', phone: was.phone ? formatPhone(was.phone) : '', notes: was.notes ?? '', teams: { shown: [], chosen: was.teams } }}
        teams={teams}
        limited={limited}
        country={person.company_country}
        canSetRole={canSetRole}
        inactive={person.inactive}
        emailHint={person.sign_in_by_others ? t('emailByOthers') : person.login === 'invited' ? t('emailInvited') : person.login_email ? <span className="wrap-anywhere">{t('emailActive', { email: person.login_email })}</span> : undefined}
        emailLocked={person.sign_in_by_others}
        submitLabel={common('save')}
        action={edit}
        cancel={<Button variant="quiet" onClick={() => change(false)}>{common('keep')}</Button>}
      />
    </Dialog>
  )
}
