'use client'
import { Pencil, Tags, Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { cleanText } from '@/lib/text'
import { createCategory, deleteCategory, renameCategory } from './actions'
import type { Category } from './queries'

function RenameCategory({ category, onClose }: { category: Category; onClose: () => void }) {
  const t = useTranslations('inventory.categories')
  const common = useTranslations('common')
  const [name, setName] = useState(category.name)
  const rename = useAction(renameCategory, { done: t('renamed'), onDone: onClose })
  useLeaveQuestion(name, rename.busy)
  return (
    <form className="grid gap-2 py-3" onSubmit={(e) => { e.preventDefault(); rename.submit({ id: category.id, name }) }}>
      <Field label={t('renameLabel', { name: category.name })} error={rename.message}>{(p) => <Input {...p} autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <div className="flex gap-2">
        <Button type="submit" size="small" busy={rename.busy} disabled={!cleanText(name)}>{t('rename')}</Button>
        <Button size="small" variant="quiet" onClick={() => { rename.clear(); onClose() }}>{common('keep')}</Button>
      </div>
    </form>
  )
}

function CategoryRow({ category }: { category: Category }) {
  const t = useTranslations('inventory.categories')
  const common = useTranslations('common')
  const [mode, setMode] = useState<'rename' | 'delete' | null>(null)
  const close = () => setMode(null)
  const remove = useAction(deleteCategory, { done: t('deleted'), onDone: close })

  if (mode === 'rename') return <RenameCategory category={category} onClose={close} />
  if (mode === 'delete')
    return (
      <div className="grid gap-2 py-3" role="group" aria-label={t('deleteLabel', { name: category.name })}>
        <p className="font-medium wrap-anywhere">{category.name}</p>
        <p>{t('deleteText', { count: category.items })}</p>
        {remove.message && <Notice tone="error">{remove.message}</Notice>}
        <div className="flex gap-2">
          <Button autoFocus size="small" variant="danger" busy={remove.busy} onClick={() => remove.submit({ id: category.id })}>{t('confirmDelete')}</Button>
          <Button size="small" variant="quiet" onClick={close}>{common('keep')}</Button>
        </div>
      </div>
    )
  return (
    <div className="flex items-center gap-1 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="font-medium wrap-anywhere">{category.name}</p>
        <p className="text-sm text-soft">{t('items', { count: category.items })}</p>
      </div>
      <button type="button" className="grid tap-icon shrink-0 place-items-center rounded-control text-soft hover:bg-floor hover:text-ink" aria-label={t('renameOne', { name: category.name })} onClick={() => setMode('rename')}>
        <Pencil aria-hidden className="size-4" />
      </button>
      <button
        type="button" className="grid tap-icon shrink-0 place-items-center rounded-control text-stop-ink hover:bg-stop-pale" aria-label={t('deleteLabel', { name: category.name })}
        onClick={() => (category.items ? setMode('delete') : remove.submit({ id: category.id }))} // nothing to lose if it is empty
      >
        <Trash2 aria-hidden className="size-4" />
      </button>
    </div>
  )
}

function CategoriesBody({ categories }: { categories: Category[] }) {
  const t = useTranslations('inventory')
  const [name, setName] = useState('')
  const add = useAction(createCategory, { done: t('categories.added'), onDone: () => setName('') })
  useLeaveQuestion(name, add.busy)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (cleanText(name)) add.submit({ name })
  }
  return (
    <>
      <form onSubmit={submit}>
        <Field label={t('categories.name')} error={add.message}>
          {(p) => (
            <div className="flex gap-2">
              <Input {...p} value={name} maxLength={100} onChange={(e) => { add.clear(); setName(e.target.value) }} />
              <Button type="submit" busy={add.busy} disabled={!cleanText(name)}>{t('categories.add')}</Button>
            </div>
          )}
        </Field>
      </form>
      {categories.length === 0 && <p className="mt-4 text-soft">{t('categories.empty')}</p>}
      <ul className="mt-4 divide-y divide-line border-t border-line">{categories.map((c) => <li key={c.id}><CategoryRow category={c} /></li>)}</ul>
    </>
  )
}

/** The company's own list of categories: add, rename, delete (FR-INV-1). */
export function CategoriesDialog({ categories }: { categories: Category[] }) {
  const t = useTranslations('inventory')
  return (
    <Dialog trigger={<Button variant="secondary"><Tags aria-hidden />{t('list.categories')}</Button>} title={t('categories.title')} description={t('categories.text')}>
      <CategoriesBody categories={categories} />
    </Dialog>
  )
}
