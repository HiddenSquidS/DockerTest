'use client'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Field, Textarea } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { addUnits } from './actions'
import { nextNumber, pastedUnits, repeatedLabels } from './labels'
import { NumberedFields, tooMany, UnitsPreview, UnitsRefused, useNumberedUnits } from './numbered-units'

const ways = ['numbered', 'list'] as const

function AddUnitsForm({ itemId, labels, onClose }: { itemId: string; labels: string[]; onClose: () => void }) {
  const t = useTranslations('inventory')
  const common = useTranslations('common')
  const [way, setWay] = useState<(typeof ways)[number]>('numbered')
  const [list, setList] = useState('')
  const { numbered, setNumbered, wrong, units: counted } = useNumberedUnits({ ...nextNumber(labels), count: '1' })
  const units = way === 'list' ? pastedUnits(list) : counted
  const repeated = repeatedLabels(units.map((u) => u.assetLabel))
  const add = useAction(addUnits, { done: t('add.done', { count: units.length }), onDone: onClose })
  useLeaveQuestion([list, numbered], add.busy)
  const problem = way === 'numbered' && wrong ? t('add.notNumbers') : tooMany(units) ? t('problems.tooManyLabels') : repeated.length ? t('add.repeated', { labels: repeated.slice(0, 5).join(', ') }) : null

  const send = (e: FormEvent) => {
    e.preventDefault()
    if (units.length && !problem) add.submit({ itemId, units })
  }
  return (
    <form onSubmit={send} noValidate className="grid gap-5">
      <fieldset>
        <legend className="sr-only">{t('add.how')}</legend>
        <div className="grid grid-cols-2 gap-1 rounded-control bg-floor p-1">
          {ways.map((w) => (
            <label key={w} className="grid min-h-8 place-items-center rounded-input border border-transparent text-sm font-medium text-soft has-checked:border-line has-checked:bg-paper has-checked:text-ink has-checked:shadow-button has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink pointer-coarse:min-h-11">
              <input type="radio" name="way" className="sr-only" checked={way === w} onChange={() => { add.clear(); setWay(w) }} />
              {t(`add.${w}`)}
            </label>
          ))}
        </div>
      </fieldset>
      {way === 'numbered' ? (
        <NumberedFields value={numbered} onChange={(next) => { add.clear(); setNumbered(next) }} />
      ) : (
        <Field label={t('add.listLabel')} hint={t('add.listHint')}>{(p) => <Textarea {...p} rows={7} value={list} onChange={(e) => { add.clear(); setList(e.target.value) }} />}</Field>
      )}
      <UnitsPreview units={units} problem={problem} />
      <UnitsRefused of={add} />
      <Actions className="mt-0">
        <Button type="submit" busy={add.busy} disabled={!units.length || !!problem}>{t('add.submit', { count: units.length })}</Button>
        <Button variant="quiet" onClick={onClose}>{common('keep')}</Button>
      </Actions>
    </form>
  )
}

export function AddUnits({ itemId, labels }: { itemId: string; labels: string[] }) {
  const t = useTranslations('inventory')
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen} trigger={<Button size={labels.length ? 'small' : 'normal'}><Plus aria-hidden />{t('units.add')}</Button>} title={t('add.title')}>
      <AddUnitsForm itemId={itemId} labels={labels} onClose={() => setOpen(false)} />
    </Dialog>
  )
}
