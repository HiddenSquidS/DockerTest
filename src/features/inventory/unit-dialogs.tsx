'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslations } from 'next-intl'
import { useForm } from 'react-hook-form'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Actions, ConfirmDialog, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { deleteUnit, retireUnit, returnToService, takeOutOfService, updateUnit } from './actions'
import { BookingList } from './booking-list'
import { eventsIn, type BookingLine } from './bookings'
import type { Unit } from './queries'
import { RemovalDialog } from './removal-dialog'
import { conditions, editUnitSchema, outOfServiceSchema, returnToServiceSchema } from './schemas'
import { useProblem } from './use-problem'

export type UnitDialog = 'edit' | 'out' | 'return' | 'retire' | 'delete'
type Props = { unit: Unit; onClose: () => void }

function EditUnit({ unit, onClose }: Props) {
  const t = useTranslations('inventory')
  const common = useTranslations('common')
  const problem = useProblem()
  const save = useAction(updateUnit, { done: t('units.saved', { label: unit.assetLabel }), onDone: onClose })
  const { register, handleSubmit, formState: { errors } } = useForm<z.input<typeof editUnitSchema>>({
    resolver: zodResolver(editUnitSchema, undefined, { raw: true }),
    defaultValues: { id: unit.id, assetLabel: unit.assetLabel, serialNumber: unit.serialNumber ?? '', condition: unit.condition, notes: unit.notes ?? '' },
  })
  const [taken] = (save.failure?.details?.taken as { assetLabel: string; itemName: string }[] | undefined) ?? []
  return (
    <Dialog open onOpenChange={onClose} title={t('units.editTitle', { label: unit.assetLabel })}>
      <form onSubmit={handleSubmit((values) => save.submit(values))} noValidate className="grid gap-5">
        <Field label={t('units.label')} error={problem(errors.assetLabel) ?? (taken && t('add.takenText', { label: taken.assetLabel, item: taken.itemName }))}>{(p) => <Input {...p} data-autofocus {...register('assetLabel')} />}</Field>
        <Field label={t('units.serial')} optional={common('optional')} error={problem(errors.serialNumber)}>{(p) => <Input {...p} {...register('serialNumber')} />}</Field>
        <Field label={t('units.condition')}>{(p) => <Select {...p} {...register('condition')}>{conditions.map((c) => <option key={c} value={c}>{t(`condition.${c}`)}</option>)}</Select>}</Field>
        <Field label={t('units.notes')} optional={common('optional')} error={problem(errors.notes)}>{(p) => <Textarea {...p} {...register('notes')} />}</Field>
        {save.message && !taken && <Notice tone="error">{save.message}</Notice>}
        <Actions className="mt-1">
          <Button type="submit" busy={save.busy}>{common('save')}</Button>
          <Button variant="quiet" onClick={onClose}>{common('cancel')}</Button>
        </Actions>
      </form>
    </Dialog>
  )
}

/** Out of service with a note, or back again. Going out first shows the events that have the unit booked (BR-9). */
function ChangeService({ unit, onClose, out, bookings }: Props & { out: boolean; bookings: BookingLine[] }) {
  const t = useTranslations('inventory')
  const common = useTranslations('common')
  const problem = useProblem()
  const label = unit.assetLabel
  const save = useAction(out ? takeOutOfService : returnToService, { done: t(out ? 'units.outDone' : 'units.returned', { label }), onDone: onClose })
  const { register, handleSubmit, formState: { errors } } = useForm<z.input<typeof outOfServiceSchema>>({
    resolver: zodResolver(out ? outOfServiceSchema : returnToServiceSchema, undefined, { raw: true }),
    defaultValues: { id: unit.id, condition: unit.condition, notes: unit.notes ?? '' },
  })
  return (
    <Dialog open onOpenChange={onClose} title={t(out ? 'units.outTitle' : 'units.returnTitle', { label })} description={t(out ? 'units.outText' : 'units.returnText')}>
      <form onSubmit={handleSubmit((values) => save.submit(values))} noValidate className="grid gap-5">
        {out && bookings.length > 0 && (
          <div className="grid gap-3">
            <Notice tone="warn" title={t('units.outAffected', { count: eventsIn(bookings) })}>{t('units.outAffectedText', { count: eventsIn(bookings) })}</Notice>
            <BookingList lines={bookings} />
          </div>
        )}
        <Field label={t(out ? 'units.outNote' : 'units.notes')} optional={out ? undefined : common('optional')} error={problem(errors.notes)}>
          {(p) => <Textarea {...p} placeholder={out ? t('units.outNotePlaceholder') : undefined} {...register('notes')} />}
        </Field>
        <Field label={t('units.condition')}>{(p) => <Select {...p} {...register('condition')}>{conditions.map((c) => <option key={c} value={c}>{t(`condition.${c}`)}</option>)}</Select>}</Field>
        {save.message && <Notice tone="error">{save.message}</Notice>}
        <Actions className="mt-1">
          <Button type="submit" busy={save.busy}>{t(out ? 'units.outConfirm' : 'units.returnConfirm')}</Button>
          <Button variant="quiet" onClick={onClose}>{common('cancel')}</Button>
        </Actions>
      </form>
    </Dialog>
  )
}

function DeleteUnit({ unit, onClose }: Props) {
  const t = useTranslations('inventory.units')
  const label = unit.assetLabel
  const remove = useAction(deleteUnit, { done: t('deleted', { label }), onDone: onClose, toastErrors: true })
  return (
    <ConfirmDialog open onOpenChange={onClose} title={t('deleteTitle', { label })} confirm={t('deleteConfirm')} busy={remove.busy} onConfirm={() => remove.submit({ id: unit.id })}>
      <p>{t('deleteText')}</p>
    </ConfirmDialog>
  )
}

export function UnitDialogs({ dialog, unit, bookings, onClose }: Props & { dialog: UnitDialog; bookings: BookingLine[] }) {
  const t = useTranslations('inventory.units')
  const label = unit.assetLabel
  if (dialog === 'edit') return <EditUnit unit={unit} onClose={onClose} />
  if (dialog === 'delete') return <DeleteUnit unit={unit} onClose={onClose} />
  if (dialog !== 'retire') return <ChangeService unit={unit} out={dialog === 'out'} bookings={bookings} onClose={onClose} />
  return (
    <RemovalDialog
      id={unit.id} bookings={bookings} run={retireUnit} onClose={onClose}
      title={t('retireTitle', { label })} blockedTitle={t('retireBlocked', { label })} confirm={t('retireConfirm')} done={t('retired', { label })}
    >
      <p>{t('retireText')}</p>
      {bookings.length > 0 && <><p>{t('retireTentative')}</p><BookingList lines={bookings} /></>}
    </RemovalDialog>
  )
}
