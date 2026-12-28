'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'
import { ButtonLink } from '@/components/ui/button'
import { useAction } from '@/components/use-action'
import { createPerson } from './actions'
import { PersonForm } from './person-form'
import type { PersonInput } from './schemas'

export function NewPerson({ canSetRole, country }: { canSetRole: boolean; country: string }) {
  const t = useTranslations('people.form')
  const common = useTranslations('common')
  const router = useRouter()
  const [form, setForm] = useState<{ nr: number; role: PersonInput['role'] }>({ nr: 1, role: 'employee' })
  const create = useAction(async ({ another, ...input }: PersonInput & { another?: boolean }) => {
    const result = await createPerson(input)
    if (!result.ok) return result
    toast.success(t('added', { name: input.fullName }))
    return { ok: true, data: { ...result.data, next: another ? input.role : null } }
  }, {
    onDone: ({ id, next }) => {
      if (next) setForm({ nr: form.nr + 1, role: next })
      else router.push(`/people/${id}`)
    },
  })
  return (
    <PersonForm
      key={form.nr} // an empty form for the next person, with the cursor in the name
      values={{ fullName: '', role: form.role, email: '', phone: '', notes: '' }}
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
