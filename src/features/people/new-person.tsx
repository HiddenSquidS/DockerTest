'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { ButtonLink } from '@/components/ui/button'
import { useAction } from '@/components/use-action'
import { createPerson } from './actions'
import { PersonForm } from './person-form'
import type { PersonInput } from './schemas'

export function NewPerson({ canSetRole }: { canSetRole: boolean }) {
  const t = useTranslations('people.form')
  const common = useTranslations('common')
  const router = useRouter()
  const create = useAction(async (input: PersonInput) => {
    const result = await createPerson(input)
    if (result.ok) toast.success(t('added', { name: input.fullName }))
    return result
  }, { onDone: ({ id }) => router.push(`/people/${id}`) })
  return (
    <PersonForm
      values={{ fullName: '', role: 'employee', email: '', phone: '', notes: '' }}
      canSetRole={canSetRole}
      submitLabel={t('create')}
      action={create}
      cancel={<ButtonLink variant="quiet" href="/people">{common('cancel')}</ButtonLink>}
    />
  )
}
