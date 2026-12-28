'use client'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { useFormContext } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Field, Input, Select } from '@/components/ui/form'
import type { ItemDetailsInput } from './schemas'
import { useProblem } from './use-problem'

/** Chooses a category, or names a new one, which is created when the item is saved. */
export function CategoryField({ categories }: { categories: { id: string; name: string }[] }) {
  const t = useTranslations('inventory.form')
  const optional = useTranslations('common')('optional')
  const problem = useProblem()
  const { register, setValue, setFocus, formState: { errors } } = useFormContext<ItemDetailsInput>()
  const [adding, setAdding] = useState(false)
  const swap = (toNew: boolean) => {
    setValue('categoryId', '')
    setValue('newCategory', '')
    flushSync(() => setAdding(toNew)) // at once: moved later, the cursor could be in another field by then
    setFocus(toNew ? 'newCategory' : 'categoryId')
  }
  const row = 'flex flex-col items-start gap-1 sm:flex-row sm:gap-2'
  return adding ? (
    <Field label={t('newCategory')} hint={t('newCategoryHint')} error={problem(errors.newCategory)}>
      {(p) => (
        <div className={row}>
          <Input {...p} {...register('newCategory')} />
          <Button variant="secondary" className="px-3" onClick={() => swap(false)}>{t('chooseCategory')}</Button>
        </div>
      )}
    </Field>
  ) : (
    <Field label={t('category')} optional={optional}>
      {(p) => (
        <div className={row}>
          <Select {...p} {...register('categoryId')}>
            <option value="">{t('noCategory')}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Button variant="secondary" className="px-3" onClick={() => swap(true)}><Plus aria-hidden />{t('newCategory')}</Button>
        </div>
      )}
    </Field>
  )
}
