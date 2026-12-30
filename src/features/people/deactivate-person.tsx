'use client'
import { Phone } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { useAction } from '@/components/use-action'
import { formatPhone } from '@/lib/phone'
import { deactivatePerson, reactivatePerson } from './actions'
import type { Person } from './queries'
import { ShiftList } from './shift-list'

/** BR-12: shows what will be declined before it happens. */
export function DeactivatePerson({ person, isMe }: { person: Person; isMe: boolean }) {
  const t = useTranslations('people.deactivate')
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const { name } = person
  const shifts = person.shifts.filter((s) => s.answer !== 'declined')
  const expected = shifts.some((s) => s.event_status === 'confirmed' && s.answer !== 'notAsked')
  const deactivate = useAction(async () => {
    const result = await deactivatePerson({ id: person.id, shiftIds: shifts.map((s) => s.id) })
    if (!result.ok && result.error === 'reload') router.refresh() // brings the new list into the open dialog
    return result
  }, { done: t('done', { name }), onDone: () => setOpen(false) })
  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}>{t('button')}</Button>
      <ConfirmDialog open={open} onOpenChange={(next) => { deactivate.clear(); setOpen(next) }} title={t('title', { name })} confirm={t('button')} onConfirm={() => deactivate.submit(undefined)} busy={deactivate.busy}>
        <div className="grid gap-4">
          {deactivate.message && <Notice tone="error">{deactivate.failure?.error === 'reload' ? t('changed') : deactivate.message}</Notice>}
          <p>{t(isMe ? 'self' : 'text')}</p>
          {shifts.length > 0 ? (
            <div>
              <p className="mb-2 font-medium">{t('shifts', { count: shifts.length })}</p>
              <ShiftList shifts={shifts} />
            </div>
          ) : (
            <p>{t('noShifts')}</p>
          )}
          {expected && !isMe && (
            <div>
              <p>{t('tellThem', { count: shifts.length })}</p>
              {person.phone && (
                <a href={`tel:${person.phone}`} className="inline-flex tap items-center gap-2 font-medium text-blue hover:underline">
                  <Phone aria-hidden className="size-4" />
                  {t('call', { phone: formatPhone(person.phone) })}
                </a>
              )}
            </div>
          )}
        </div>
      </ConfirmDialog>
    </>
  )
}

export function ReactivatePerson({ person }: { person: Person }) {
  const t = useTranslations('people.person')
  const reactivate = useAction(reactivatePerson, { done: t('reactivated', { name: person.name }), toastErrors: true })
  return <Button size="small" busy={reactivate.busy} onClick={() => reactivate.submit({ id: person.id })}>{t('reactivate')}</Button>
}
