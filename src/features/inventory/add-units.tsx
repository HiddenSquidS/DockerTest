'use client'
import { Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input, Textarea } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { addUnits } from './actions'
import { nextNumber, numberedLabels, pastedUnits, repeatedLabels } from './labels'
import { MAX_NEW_UNITS } from './schemas'

const ways = ['numbered', 'list'] as const

function AddUnitsForm({ itemId, labels, onClose }: { itemId: string; labels: string[]; onClose: () => void }) {
  const t = useTranslations('inventory')
  const common = useTranslations('common')
  const [way, setWay] = useState<(typeof ways)[number]>('numbered')
  const [numbered, setNumbered] = useState({ ...nextNumber(labels), count: '1' })
  const [list, setList] = useState('')
  const units = way === 'list' ? pastedUnits(list) : numberedLabels(numbered.prefix, numbered.start, Number(numbered.count)).map((assetLabel) => ({ assetLabel, serialNumber: '' }))
  const repeated = repeatedLabels(units.map((u) => u.assetLabel))
  const add = useAction(addUnits, { done: t('add.done', { count: units.length }), onDone: onClose })
  const taken = add.failure?.details?.taken as { assetLabel: string; itemName: string }[] | undefined
  const problem = units.length > MAX_NEW_UNITS ? t('problems.tooManyLabels') : repeated.length ? t('add.repeated', { labels: repeated.slice(0, 5).join(', ') }) : null

  const send = (e: FormEvent) => {
    e.preventDefault()
    if (units.length && !problem) add.submit({ itemId, units })
  }
  const set = (key: keyof typeof numbered) => (e: { target: { value: string } }) => { add.clear(); setNumbered({ ...numbered, [key]: e.target.value }) }
  return (
    <form onSubmit={send} noValidate className="grid gap-5">
      <fieldset>
        <legend className="sr-only">{t('add.how')}</legend>
        <div className="grid grid-cols-2 rounded-control border border-congo p-0.5">
          {ways.map((w) => (
            <label key={w} className="grid min-h-11 place-items-center rounded-sm font-semibold text-congo has-checked:bg-congo has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-congo">
              <input type="radio" name="way" className="sr-only" checked={way === w} onChange={() => { add.clear(); setWay(w) }} />
              {t(`add.${w}`)}
            </label>
          ))}
        </div>
      </fieldset>
      {way === 'numbered' ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-[2fr_1fr_1fr]">
          <Field label={t('add.prefix')} className="col-span-2 sm:col-span-1">{(p) => <Input {...p} data-autofocus value={numbered.prefix} placeholder="MIC-" maxLength={80} onChange={set('prefix')} />}</Field>
          <Field label={t('add.start')}>{(p) => <Input {...p} inputMode="numeric" className="num" value={numbered.start} onChange={set('start')} />}</Field>
          <Field label={t('add.count')}>{(p) => <Input {...p} inputMode="numeric" className="num" value={numbered.count} onChange={set('count')} />}</Field>
        </div>
      ) : (
        <Field label={t('add.listLabel')} hint={t('add.listHint')}>{(p) => <Textarea {...p} rows={7} value={list} onChange={(e) => { add.clear(); setList(e.target.value) }} />}</Field>
      )}
      <div aria-live="polite">
        {problem ? <p className="font-medium text-stop">{problem}</p> : units.length > 0 && <p>{t('add.preview', { count: units.length, first: units[0]!.assetLabel, last: units.at(-1)!.assetLabel })}</p>}
      </div>
      {taken ? (
        <Notice tone="error" title={t('add.taken')}>
          <ul>{taken.slice(0, 5).map((u) => <li key={u.assetLabel}>{t('add.takenText', { label: u.assetLabel, item: u.itemName })}</li>)}</ul>
          {taken.length > 5 && <p>{t('bookings.moreLabels', { count: taken.length - 5 })}</p>}
          <p className="mt-1">{t('add.takenHint')}</p>
        </Notice>
      ) : add.message && <Notice tone="error">{add.message}</Notice>}
      <Actions className="mt-0">
        <Button type="submit" busy={add.busy} disabled={!units.length || !!problem}>{t('add.submit', { count: units.length })}</Button>
        <Button variant="quiet" onClick={onClose}>{common('cancel')}</Button>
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
