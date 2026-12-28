'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { FormProvider, useForm, useWatch, type Resolver } from 'react-hook-form'
import type { z } from 'zod'
import { Button, ButtonLink } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { createItem } from './actions'
import { emptyDetails, ItemFields } from './item-fields'
import { newItemSchema, trackings, type ItemDetailsInput } from './schemas'
import { useProblem } from './use-problem'

type Values = ItemDetailsInput & { tracking: (typeof trackings)[number]; quantity: string }
type NewItem = z.input<typeof newItemSchema>

export function NewItemForm({ categories }: { categories: { id: string; name: string }[] }) {
  const t = useTranslations('inventory.form')
  const common = useTranslations('common')
  const problem = useProblem()
  const router = useRouter()
  const form = useForm<Values>({
    resolver: zodResolver(newItemSchema, undefined, { raw: true }) as Resolver<Values>,
    defaultValues: { ...emptyDetails, tracking: 'individual', quantity: '' },
  })
  const create = useAction(createItem, { done: t('created'), onDone: ({ id }) => router.push(`/inventory/${id}`) })
  const { errors } = form.formState
  const tracking = useWatch({ control: form.control, name: 'tracking' })
  return (
    <FormProvider {...form}>
      <form onSubmit={form.handleSubmit((values) => create.submit(values as NewItem))} noValidate className="grid gap-5">
        <ItemFields categories={categories} />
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
        {create.message && <Notice tone="error">{create.message}</Notice>}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" busy={create.busy}>{t('create')}</Button>
          <ButtonLink variant="quiet" href="/inventory">{common('cancel')}</ButtonLink>
        </div>
      </form>
    </FormProvider>
  )
}
