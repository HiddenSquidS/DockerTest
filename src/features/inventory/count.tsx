'use client'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Actions, ConfirmDialog, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { Panel } from '@/components/ui/page'
import { useAction } from '@/components/use-action'
import type { ActionResult } from '@/lib/action'
import { changeTracking, setCount } from './actions'
import { BookingList } from './booking-list'
import type { BookingLine } from './bookings'
import type { ItemPage } from './queries'

/** One number, for changing the count and for starting to count this way. */
function CountForm({ value, label, hint, submit, done, run, onClose }: {
  value: string
  label: string
  hint?: string
  submit: string
  done: string
  run: (quantity: string) => Promise<ActionResult<unknown>>
  onClose: () => void
}) {
  const t = useTranslations('inventory')
  const common = useTranslations('common')
  const [quantity, setQuantity] = useState(value)
  const save = useAction(run, { done, onDone: onClose })
  useLeaveQuestion(quantity, save.busy)
  const refused = save.failure?.error === 'bulk_not_enough' ? (save.failure.details as { minimum: number; bookings: BookingLine[] } | undefined) : undefined
  const send = (e: FormEvent) => {
    e.preventDefault()
    save.submit(quantity)
  }
  return (
    <form onSubmit={send} noValidate className="grid gap-4">
      <Field label={label} hint={hint} error={save.failure?.fields?.quantity && t('problems.count')}>
        {(p) => <Input {...p} data-autofocus onFocus={(e) => e.target.select()} inputMode="numeric" className="num max-w-40" value={quantity} onChange={(e) => setQuantity(e.target.value)} />}
      </Field>
      {refused ? (
        <>
          <Notice tone="error" title={t('count.refused', { minimum: refused.minimum })}>{t('count.refusedText', { minimum: refused.minimum })}</Notice>
          <BookingList lines={refused.bookings} />
          {refused.bookings.some((b) => b.hidden) && <p className="text-soft">{t('bookings.hiddenText')}</p>}
        </>
      ) : save.message && !save.failure?.fields && <Notice tone="error">{save.message}</Notice>}
      <Actions className="mt-1">
        <Button type="submit" busy={save.busy}>{submit}</Button>
        <Button variant="quiet" onClick={onClose}>{common('keep')}</Button>
      </Actions>
    </form>
  )
}

/** The stock with what is booked at the busiest moment: promises solid, plans hatched. The text below says the same. */
function PeakBar({ firm, everyone, count }: { firm: number; everyone: number; count: number }) {
  const width = (n: number) => ({ width: `${(100 * n) / Math.max(everyone, count)}%` })
  return (
    <div aria-hidden className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-line">
      <span className="bg-blue" style={width(firm)} />
      <span className={everyone > firm ? 'tentative-fill' : ''} style={width(everyone - firm)} />
    </div>
  )
}

/** Stock of an item that is only counted (FR-INV-4, BR-10). */
export function CountPanel({ item }: { item: ItemPage }) {
  const t = useTranslations('inventory')
  const [open, setOpen] = useState<'count' | 'units' | null>(null)
  const close = () => setOpen(null)
  const count = item.bulkQuantity ?? 0
  const { firm, everyone } = item.peak
  const toUnits = useAction(changeTracking, { done: t('tracking.changed'), onDone: close, toastErrors: true })
  return (
    <Panel aria-labelledby="stock" className="self-start">
      <h2 id="stock">{t('count.title')}</h2>
      <p className="num mt-2 text-3xl font-semibold">{t('stock.pieces', { count })}</p>
      {everyone > 0 && <PeakBar firm={firm} everyone={everyone} count={count} />}
      <p className="mt-2">{firm ? t('count.peak', { peak: firm }) : t('count.free')}{everyone > firm && everyone <= count && ` ${t('count.everyone', { needed: everyone })}`}</p>
      {everyone > count && <Notice tone="warn" className="mt-4">{t('count.tooMany', { needed: everyone, count })}</Notice>}
      {!item.archivedAt && (
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setOpen('count')}>{t('count.change')}</Button>
          {!item.used && <Button variant="secondary" onClick={() => setOpen('units')}>{t('tracking.toUnits')}</Button>}
        </div>
      )}
      <Dialog open={open === 'count'} onOpenChange={close} title={t('count.changeTitle')}>
        <CountForm
          value={String(count)} label={t('count.label')} hint={firm ? t('count.minimum', { minimum: firm }) : undefined} submit={t('count.save')} done={t('count.saved')}
          run={(quantity) => setCount({ id: item.id, quantity, oldQuantity: count })} onClose={close}
        />
      </Dialog>
      <ConfirmDialog open={open === 'units'} onOpenChange={close} title={t('tracking.toUnitsTitle')} confirm={t('tracking.toUnitsConfirm')} danger={false} busy={toUnits.busy} onConfirm={() => toUnits.submit({ id: item.id, tracking: 'individual' })}>
        <p>{t('tracking.toUnitsText', { count })}</p>
      </ConfirmDialog>
    </Panel>
  )
}

export function ToBulkButton({ id }: { id: string }) {
  const t = useTranslations('inventory')
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen} trigger={<Button variant="secondary">{t('tracking.toBulk')}</Button>} title={t('tracking.toBulkTitle')} description={t('tracking.toBulkText')}>
      <CountForm
        value="" label={t('form.quantity')} hint={t('form.quantityHint')} submit={t('tracking.toBulkConfirm')} done={t('tracking.changed')}
        run={(quantity) => changeTracking({ id, tracking: 'bulk', quantity })} onClose={() => setOpen(false)}
      />
    </Dialog>
  )
}
