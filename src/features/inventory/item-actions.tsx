'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { Archive, Pencil, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { FormProvider, useForm } from 'react-hook-form'
import type { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Actions, ConfirmDialog, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { useAction } from '@/components/use-action'
import { archiveItem, deleteItem, restoreItem, updateItem } from './actions'
import { ItemFields } from './item-fields'
import type { ItemPage } from './queries'
import { RemovalDialog } from './removal-dialog'
import { editItemSchema } from './schemas'

type Categories = { id: string; name: string }[]

function EditForm({ item, categories, onClose }: { item: ItemPage; categories: Categories; onClose: () => void }) {
  const common = useTranslations('common')
  const save = useAction(updateItem, { done: common('saved'), onDone: onClose })
  const form = useForm<z.input<typeof editItemSchema>>({
    resolver: zodResolver(editItemSchema, undefined, { raw: true }),
    defaultValues: { id: item.id, name: item.name, itemGroup: item.itemGroup, categoryId: item.categoryId ?? '', newCategory: '', brand: item.brand ?? '', model: item.model ?? '', notes: item.notes ?? '' },
  })
  return (
    <FormProvider {...form}>
      <form onSubmit={form.handleSubmit((values) => save.submit(values))} noValidate className="grid gap-5">
        <ItemFields categories={categories} />
        {save.message && <Notice tone="error">{save.message}</Notice>}
        <Actions className="mt-1">
          <Button type="submit" busy={save.busy}>{common('save')}</Button>
          <Button variant="quiet" onClick={onClose}>{common('cancel')}</Button>
        </Actions>
      </form>
    </FormProvider>
  )
}

/** Edit, archive and delete, at the top of the item page. An item that was ever on an event cannot be deleted. */
export function ItemActions({ item, categories }: { item: ItemPage; categories: Categories }) {
  const t = useTranslations('inventory')
  const router = useRouter()
  const [open, setOpen] = useState<'edit' | 'archive' | 'delete' | null>(null)
  const close = () => setOpen(null)
  const remove = useAction(deleteItem, { done: t('item.deleted'), onDone: () => router.replace('/inventory'), toastErrors: true })
  const { name } = item
  return (
    <>
      {!item.archivedAt && (
        <>
          <Button size="small" variant="secondary" onClick={() => setOpen('edit')}><Pencil aria-hidden />{t('item.edit')}</Button>
          <Button size="small" variant="quiet" onClick={() => { router.refresh(); setOpen('archive') }}><Archive aria-hidden />{t('item.archive')}</Button>
        </>
      )}
      {!item.used && <Button size="small" variant="quiet" className="text-stop hover:bg-stop-pale" onClick={() => setOpen('delete')}><Trash2 aria-hidden />{t('item.delete')}</Button>}

      <Dialog open={open === 'edit'} onOpenChange={close} title={t('form.editTitle')}><EditForm item={item} categories={categories} onClose={close} /></Dialog>
      {open === 'archive' && (
        <RemovalDialog
          id={item.id} bookings={item.bookings} run={archiveItem} onClose={close}
          title={t('item.archiveTitle', { name })} blockedTitle={t('item.archiveBlocked', { name })} confirm={t('item.archiveConfirm')} done={t('item.archived')}
        >
          <p>{t('item.archiveText')}</p>
        </RemovalDialog>
      )}
      <ConfirmDialog open={open === 'delete'} onOpenChange={close} title={t('item.deleteTitle', { name })} confirm={t('item.deleteConfirm')} busy={remove.busy} onConfirm={() => remove.submit({ id: item.id })}>
        <p>{item.units.length ? t('item.deleteWithUnits', { count: item.units.length }) : t('item.deleteText')}</p>
      </ConfirmDialog>
    </>
  )
}

export function RestoreButton({ id }: { id: string }) {
  const t = useTranslations('inventory.item')
  const restore = useAction(restoreItem, { done: t('restored'), toastErrors: true })
  return <Button size="small" variant="secondary" busy={restore.busy} onClick={() => restore.submit({ id })}>{t('restore')}</Button>
}
