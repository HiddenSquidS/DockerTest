'use client'
import { UserPlus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useLeaveQuestion } from '@/components/leave'
import { Button, ButtonLink } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Checkbox, SearchInput } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { matches } from '@/features/people/search'
import { addMembers } from './actions'
import type { TeamDetails } from './load'

export function AddMembers({ team }: { team: TeamDetails }) {
  const t = useTranslations('teams.people')
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen} title={t('addTo', { name: team.name })} trigger={<Button size="small" variant="secondary"><UserPlus aria-hidden />{t('add')}</Button>}>
      <PeopleForm team={team} onClose={() => setOpen(false)} />
    </Dialog>
  )
}

function PeopleForm({ team, onClose }: { team: TeamDetails; onClose: () => void }) {
  const t = useTranslations('teams.people')
  const common = useTranslations('common')
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const add = useAction(async (employeeIds: string[]) => {
    const result = await addMembers({ id: team.id, employeeIds })
    return result.ok ? { ...result, data: { count: employeeIds.length } } : result
  }, { done: ({ count }) => t('added', { count }), onDone: onClose })
  useLeaveQuestion(picked, add.busy)
  if (!team.others.length)
    return (
      <>
        <p>{t('everybody')}</p>
        <Actions><ButtonLink href="/people/new">{t('addPerson')}</ButtonLink></Actions>
      </>
    )

  const shown = team.others.filter((p) => picked.includes(p.id) || matches(p, search))
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (picked.length) add.submit(picked)
      }}
    >
      {add.message && <Notice tone="error" className="mb-4">{add.message}</Notice>}
      {team.others.length > 7 && (
        <div className="sticky -top-5 z-10 -mx-5 -mt-3 bg-paper px-5 pt-4 pb-3 sm:-top-6 sm:-mx-6 sm:px-6">
          <SearchInput aria-label={t('search')} placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}
      <p className="sr-only" role="status">{search && t('found', { count: shown.length })}</p>
      {shown.length === 0 && <p className="text-soft">{t('noMatch')}</p>}
      <ul className="mb-4 divide-y divide-line border-y border-line empty:hidden">
        {shown.map((p) => (
          <li key={p.id}>
            <Checkbox
              label={<span className="font-medium wrap-anywhere">{p.name}</span>}
              checked={picked.includes(p.id)}
              onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((id) => id !== p.id))}
            />
          </li>
        ))}
      </ul>
      <div className="sticky -bottom-5 z-20 -mx-5 -mb-3 border-t border-line bg-paper px-5 py-4 sm:-bottom-6 sm:-mx-6 sm:px-6 short:py-2">
        <Actions className="mt-0">
          <Button type="submit" busy={add.busy} disabled={!picked.length}>{t('submit', { count: picked.length })}</Button>
          <Button variant="quiet" className="short:hidden" onClick={onClose}>{common('keep')}</Button>
        </Actions>
      </div>
    </form>
  )
}
