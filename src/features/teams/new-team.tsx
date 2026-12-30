'use client'
import { Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useAction } from '@/components/use-action'
import { cleanText } from '@/lib/text'
import { createTeam } from './actions'
import { TeamForm } from './team-form'

/** Leads on to the page of the new team, where its people are added. */
export function NewTeam() {
  const t = useTranslations('teams')
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const create = useAction(async (input: { name: string }) => {
    const result = await createTeam(input)
    return result.ok ? { ...result, data: { ...result.data, name: cleanText(input.name) } } : result
  }, {
    done: ({ name }) => t('form.created', { name }),
    onDone: ({ id }) => {
      setOpen(false)
      router.push(`/people/teams/${id}`)
    },
  })
  const change = (next: boolean) => {
    create.clear()
    setOpen(next)
  }
  return (
    <Dialog open={open} onOpenChange={change} title={t('form.newTitle')} trigger={<Button><Plus aria-hidden />{t('list.new')}</Button>}>
      <TeamForm submitLabel={t('form.create')} action={create} onCancel={() => change(false)} />
    </Dialog>
  )
}
