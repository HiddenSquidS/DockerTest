'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { FormProvider, useForm, useWatch, type Resolver } from 'react-hook-form'
import { toast } from 'sonner'
import type { z } from 'zod'
import { Button, ButtonLink } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { createItem } from './actions'
import { emptyDetails, ItemFields } from './item-fields'
import { NumberedFields, tooMany, UnitsPreview, UnitsRefused, useNumberedUnits } from './numbered-units'
import { newItemSchema, trackings, type ItemDetailsInput } from './schemas'
import { useProblem } from './use-problem'

type Values = ItemDetailsInput & { tracking: (typeof trackings)[number]; quantity: string }
type NewItem = z.input<typeof newItemSchema>
const noUnits = { prefix: '', start: '01', count: '' }

export function NewItemForm({ categories }: { categories: { id: string; name: string }[] }) {
  const t = useTranslations('inventory.form')
  const texts = useTranslations('inventory')
  const common = useTranslations('common')
  const problem = useProblem()
  const router = useRouter()
  const form = useForm<Values>({
    resolver: zodResolver(newItemSchema, undefined, { raw: true }) as Resolver<Values>,
    defaultValues: { ...emptyDetails, tracking: 'individual', quantity: '' },
  })
  const { numbered, setNumbered, units } = useNumberedUnits(noUnits)
  const create = useAction(async ({ another, ...item }: NewItem & { another: boolean }) => {
    const result = await createItem(item)
    if (!result.ok) return result
    toast.success(t('created', { name: item.name.trim() }))
    return { ok: true, data: { ...result.data, another } }
  }, {
    onDone: ({ id, another }) => {
      if (!another) return router.push(`/inventory/${id}`)
      // The next item is often of the same kind: group, category and way of counting stay.
      const { itemGroup, categoryId, newCategory, tracking } = form.getValues()
      form.reset({ ...emptyDetails, itemGroup, categoryId, newCategory, tracking, quantity: '' }, { keepFieldsRef: true })
      setNumbered(noUnits)
      form.setFocus('name')
    },
  })
  const { errors } = form.formState
  const tracking = useWatch({ control: form.control, name: 'tracking' })
  // "How many" may stay empty: units can be added later.
  const badUnits = tracking === 'bulk' || !numbered.count.trim() ? null : tooMany(units) ? texts('problems.tooManyLabels') : units.length ? null : texts('add.notNumbers')
  const save = (another: boolean) => form.handleSubmit((values) => {
    if (!badUnits) create.submit({ ...values, ...(tracking === 'individual' && { units }), another } as NewItem & { another: boolean })
  })
  return (
    <FormProvider {...form}>
      <form onSubmit={save(false)} noValidate className="grid gap-5">
        <ItemFields categories={categories} autoFocus />
        <fieldset className="grid gap-2">
          <legend className="font-semibold">{t('tracking')}</legend>
          <p className="mb-1 text-soft">{t('trackingHint')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {trackings.map((way) => (
              <label key={way} className="flex items-start gap-3 rounded-control border border-field p-4 has-checked:border-congo has-checked:bg-congo-pale has-checked:outline has-checked:outline-congo">
                <input type="radio" value={way} className="mt-1 size-5 shrink-0 accent-congo" {...form.register('tracking')} />
                <span><span className="font-semibold">{t(way)}</span><span className="block text-soft">{t(`${way}Hint`)}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        {tracking === 'bulk' && (
          <Field label={t('quantity')} hint={t('quantityHint')} error={problem(errors.quantity)} className="sm:max-w-64">
            {(p) => <Input {...p} inputMode="numeric" className="num" {...form.register('quantity')} />}
          </Field>
        )}
        {tracking === 'individual' && (
          <div className="grid gap-2">
            <NumberedFields value={numbered} onChange={setNumbered} countFirst />
            <p className="text-base text-soft">{t('unitsHint')}</p>
            <UnitsPreview units={units} problem={badUnits} />
          </div>
        )}
        <UnitsRefused of={create} />
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" busy={create.busy}>{t('create')}</Button>
          <Button variant="secondary" busy={create.busy} onClick={save(true)}>{t('createAnother')}</Button>
          <ButtonLink variant="quiet" href="/inventory">{common('cancel')}</ButtonLink>
        </div>
      </form>
    </FormProvider>
  )
}
