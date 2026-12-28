'use client'
import { useTranslations } from 'next-intl'
import { useFormContext } from 'react-hook-form'
import { Field, Input, Textarea } from '@/components/ui/form'
import { CategoryField } from './category-field'
import { itemGroups, type ItemDetailsInput } from './schemas'
import { useProblem } from './use-problem'

export const emptyDetails: ItemDetailsInput = { name: '', itemGroup: 'musical', categoryId: '', newCategory: '', brand: '', model: '', notes: '' }

/** The details of an item, for a new one and for editing. Used inside a FormProvider. */
export function ItemFields({ categories, autoFocus }: { categories: { id: string; name: string }[]; autoFocus?: boolean }) {
  const t = useTranslations('inventory')
  const optional = useTranslations('common')('optional')
  const problem = useProblem()
  const { register, formState: { errors } } = useFormContext<ItemDetailsInput>()
  return (
    <>
      <Field label={t('form.name')} hint={t('form.nameHint')} error={problem(errors.name)}>{(p) => <Input {...p} autoFocus={autoFocus} {...register('name')} />}</Field>
      <fieldset>
        <legend className="mb-1.5 font-semibold">{t('form.group')}</legend>
        <div className="flex flex-wrap gap-x-6">
          {itemGroups.map((group) => (
            <label key={group} className="flex min-h-11 items-center gap-2.5">
              <input type="radio" value={group} className="size-5 accent-congo" {...register('itemGroup')} />
              {t(`group.${group}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <CategoryField categories={categories} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t('form.brand')} optional={optional} error={problem(errors.brand)}>{(p) => <Input {...p} {...register('brand')} />}</Field>
        <Field label={t('form.model')} optional={optional} error={problem(errors.model)}>{(p) => <Input {...p} {...register('model')} />}</Field>
      </div>
      <Field label={t('form.notes')} optional={optional} error={problem(errors.notes)}>{(p) => <Textarea {...p} {...register('notes')} />}</Field>
    </>
  )
}
