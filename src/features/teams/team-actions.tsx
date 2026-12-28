'use client'
import { Pencil } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { useAction } from '@/components/use-action'
import { deleteTeam, renameTeam } from './actions'
import type { TeamDetails } from './load'
import { TeamForm } from './team-form'

export function RenameTeam({ team }: { team: TeamDetails }) {
  const t = useTranslations('teams.form')
  const [open, setOpen] = useState(false)
  const rename = useAction(({ name }: { name: string }) => renameTeam({ id: team.id, name }), { done: t('renamed'), onDone: () => setOpen(false) })
  const change = (next: boolean) => {
    rename.clear()
    setOpen(next)
  }
  return (
    <Dialog open={open} onOpenChange={change} title={t('renameTitle')} trigger={<Button variant="secondary"><Pencil aria-hidden />{t('rename')}</Button>}>
      <TeamForm name={team.name} submitLabel={t('rename')} action={rename} onCancel={() => change(false)} />
    </Dialog>
  )
}

/** Says what goes and what stays, and who sees less afterwards (FR-TEAM-1). */
export function DeleteTeam({ team }: { team: TeamDetails }) {
  const t = useTranslations('teams.delete')
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const remove = useAction(deleteTeam, { done: t('deleted', { name: team.name }), onDone: () => router.replace('/people/teams') })
  const names = (people: TeamDetails['members']) => ({ count: people.length, names: people.map((p) => p.name).join(', ') })
  const leaders = team.members.filter((p) => p.leader && !p.inactive && p.role === 'employee')
  const limited = team.members.filter((p) => p.last_view)
  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}>{t('button')}</Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => { remove.clear(); setOpen(next) }}
        title={t('title', { name: team.name })}
        confirm={t('button')}
        onConfirm={() => remove.submit({ id: team.id })}
        busy={remove.busy}
      >
        <div className="grid gap-3">
          {remove.message && <Notice tone="error">{remove.message}</Notice>}
          <p>{t('people', { count: team.members.length })}</p>
          {team.open_events > 0 && <p>{t('events', { count: team.open_events })}</p>}
          {leaders.length > 0 && <p>{t('leaders', names(leaders))}</p>}
          {limited.length > 0 && <Notice tone="warn">{t('limited', names(limited))}</Notice>}
        </div>
      </ConfirmDialog>
    </>
  )
}
