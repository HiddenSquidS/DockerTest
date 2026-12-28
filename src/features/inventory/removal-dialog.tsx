'use client'
import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { useAction } from '@/components/use-action'
import type { ActionResult } from '@/lib/action'
import { BookingList } from './booking-list'
import { eventsIn, type BookingLine } from './bookings'

/** Archives an item or retires a unit. While confirmed events still need it, it shows them instead (BR-9); tentative ones are only named. */
export function RemovalDialog({ id, title, blockedTitle, bookings, run, confirm, done, onClose, children }: {
  id: string
  title: string
  blockedTitle: string
  bookings: BookingLine[]
  run: (input: { id: string }) => Promise<ActionResult<unknown>>
  confirm: string
  done: string
  onClose: () => void
  children: ReactNode
}) {
  const t = useTranslations('inventory.bookings')
  const common = useTranslations('common')
  const remove = useAction(run, { done, onDone: onClose })
  const refusedFor = remove.failure?.details?.bookings as BookingLine[] | undefined
  const blocking = refusedFor ?? bookings.filter((b) => b.status === 'confirmed')
  if (blocking.length)
    return (
      <Dialog open onOpenChange={onClose} title={blockedTitle} description={t('blockedText', { count: eventsIn(blocking) })}>
        <BookingList lines={blocking} className="border-t border-line pt-3" />
        {blocking.some((b) => b.hidden) && <p className="mt-3 text-soft">{t('hiddenText')}</p>}
        <Actions><Button variant="secondary" onClick={onClose}>{common('keep')}</Button></Actions>
      </Dialog>
    )
  return (
    <Dialog open onOpenChange={onClose} title={title}>
      <div className="grid gap-3">
        {children}
        {bookings.length > 0 && <><p>{t('tentative')}</p><BookingList lines={bookings} /></>}
      </div>
      {remove.message && <Notice tone="error" className="mt-4">{remove.message}</Notice>}
      <Actions>
        <Button variant="danger" busy={remove.busy} onClick={() => remove.submit({ id })}>{confirm}</Button>
        <Button variant="quiet" onClick={onClose}>{common('keep')}</Button>
      </Actions>
    </Dialog>
  )
}
