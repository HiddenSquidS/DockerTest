'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import Link from '@/components/link'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/dialog'
import { Notice, Tag } from '@/components/ui/feedback'
import { Checkbox } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { cn } from '@/lib/cn'
import { removeMember, setLeader } from './actions'
import type { TeamDetails, TeamPerson } from './load'

export const MemberList = ({ team }: { team: TeamDetails }) => (
  <ul className="divide-y divide-line">{team.members.map((p) => <MemberRow key={p.id} teamId={team.id} person={p} />)}</ul>
)

function MemberRow({ teamId, person: p }: { teamId: string; person: TeamPerson }) {
  const t = useTranslations('teams.people')
  const people = useTranslations('people')
  const common = useTranslations('common')
  const { name } = p
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 py-2">
      <div className="min-w-0 flex-1 basis-56 py-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={`/people/${p.id}`} className={cn('tap-text min-w-0 font-medium wrap-anywhere hover:underline', p.inactive ? 'text-soft' : 'text-blue')}>{name}</Link>
          {p.inactive && <Tag>{people('inactive')}</Tag>}
          {p.leader && !p.changeable && <Tag>{t('leader')}</Tag>}
        </p>
        {p.role !== 'employee' && <p className="text-sm text-soft">{common(`role.${p.role}`)}</p>}
        {p.leader && !p.login && !p.inactive && (
          <p className="text-sm text-wait-ink">{t.rich('noLogin', { link: (text) => <Link href={`/people/${p.id}`} className="tap-text font-medium underline">{text}</Link> })}</p>
        )}
        {!p.changeable && <p className="text-sm text-soft">{t('onlyOwner')}</p>}
      </div>
      {p.changeable && (
        <div className="flex items-center justify-between gap-x-4 max-sm:w-full">
          {(!p.inactive || p.leader) && <LeaderBox teamId={teamId} person={p} />}
          <Remove teamId={teamId} person={p} />
        </div>
      )}
    </li>
  )
}

/** Saved at once. The tick follows the finger and goes back if it is refused. */
function LeaderBox({ teamId, person: { id, name, leader } }: { teamId: string; person: TeamPerson }) {
  const t = useTranslations('teams.people')
  const save = useAction(setLeader, { done: t(leader ? 'noLeader' : 'madeLeader', { name }), toastErrors: true })
  return (
    <Checkbox
      label={t('leader')}
      aria-label={t('leaderOf', { name })}
      aria-busy={save.busy}
      className="items-center py-1"
      checked={save.busy ? !leader : leader}
      onChange={() => { if (!save.busy) save.submit({ id: teamId, employeeId: id, leader: !leader }) }}
    />
  )
}

/** Asks if someone would see nothing afterwards, or would stop leading: everyone else is quickly added again. */
function Remove({ teamId, person: { id, name, leader, last_view } }: { teamId: string; person: TeamPerson }) {
  const t = useTranslations('teams.people')
  const [open, setOpen] = useState(false)
  const remove = useAction(removeMember, { done: t('removed', { name }), onDone: () => setOpen(false), toastErrors: !open })
  const asks = last_view || leader
  const go = () => remove.submit({ id: teamId, employeeId: id })
  return (
    <>
      <Button size="small" variant="danger" busy={remove.busy} aria-label={t('removeNamed', { name })} onClick={() => (asks ? setOpen(true) : go())}>{t('remove')}</Button>
      {asks && (
        <ConfirmDialog open={open} onOpenChange={(next) => { remove.clear(); setOpen(next) }} title={t(last_view ? 'lastTitle' : 'leaderTitle', { name })} confirm={t('remove')} onConfirm={go} busy={remove.busy}>
          {remove.message && <Notice tone="error" className="mb-4">{remove.message}</Notice>}
          <p>{t(last_view ? 'lastText' : 'leaderGone', { name })}</p>
        </ConfirmDialog>
      )}
    </>
  )
}
