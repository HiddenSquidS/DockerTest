'use client'
import { Archive, CircleCheck, Pencil, Trash2, Wrench } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Tag } from '@/components/ui/feedback'
import { Menu, type MenuAction } from '@/components/ui/menu'
import { Panel, SectionHeader } from '@/components/ui/page'
import { formatDateTime } from '@/lib/time'
import { AddUnits } from './add-units'
import type { BookingLine } from './bookings'
import { ToBulkButton } from './count'
import type { ItemPage, Unit } from './queries'
import { UnitDialogs, type UnitDialog } from './unit-dialogs'
import { useLatest } from './use-latest'

// Same columns in the header and in every row
const columns = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 sm:grid-cols-[6rem_1fr_5.5rem_7.5rem_2.75rem]'

function UnitRow({ unit, away, onOpen }: { unit: Unit; away?: BookingLine; onOpen?: (dialog: UnitDialog) => void }) {
  const t = useTranslations('inventory')
  const actions: MenuAction[] = [
    { icon: <Pencil aria-hidden />, label: t('units.edit'), onSelect: () => onOpen?.('edit') },
    unit.status === 'in_service'
      ? { icon: <Wrench aria-hidden />, label: t('units.out'), onSelect: () => onOpen?.('out') }
      : { icon: <CircleCheck aria-hidden />, label: t('units.return'), onSelect: () => onOpen?.('return') },
    ...(unit.status === 'retired' ? [] : [{ icon: <Archive aria-hidden />, label: t('units.retire'), onSelect: () => onOpen?.('retire') }]),
    ...(unit.used ? [] : [{ icon: <Trash2 aria-hidden />, label: t('units.delete'), danger: true, onSelect: () => onOpen?.('delete') }]),
  ]
  return (
    <li className={`${columns} border-t border-line py-1.5`}>
      <div className="col-start-1 tabular-nums font-medium wrap-anywhere">{unit.assetLabel}</div>
      <div className="col-start-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 sm:contents">
        <span className="min-w-0 wrap-anywhere text-soft">{unit.serialNumber ?? <span className="max-sm:hidden">–</span>}</span>
        <span className="max-sm:text-soft"><span className="sr-only">{t('units.condition')}: </span>{t(`condition.${unit.condition}`)}</span>
        <span>
          {unit.status === 'in_service' ? <span className="text-soft">{t('status.in_service')}</span> : <Tag look={unit.status === 'out_of_service' ? 'stop' : 'plain'}>{t(`status.${unit.status}`)}</Tag>}
        </span>
      </div>
      <div className="col-start-2 row-start-1 row-end-3 self-start sm:col-start-5 sm:row-end-2 sm:self-center">{onOpen && <Menu label={t('units.more', { label: unit.assetLabel })} actions={actions} />}</div>
      {(away || unit.notes) && (
        <div className="col-span-full pb-1 sm:col-start-2">
          {away && <p className="text-soft">{t('units.away', { event: away.eventName ?? t('units.anotherEvent'), time: formatDateTime(away.gearBackAt, away.timeZone) })}</p>}
          {unit.notes && <p className="wrap-anywhere whitespace-pre-line text-soft">{unit.notes}</p>}
        </div>
      )}
    </li>
  )
}

/** Every piece of an item (FR-INV-3): where it is now, its state, and what can be done with it. */
export function UnitsPanel({ item: shown, now }: { item: ItemPage; now: Date }) {
  const t = useTranslations('inventory')
  const router = useRouter()
  const [item, setSaved] = useLatest(shown)
  const [open, setOpen] = useState<{ id: string; dialog: UnitDialog } | null>(null)
  const current = item.units.filter((u) => u.status !== 'retired')
  const retired = item.units.filter((u) => u.status === 'retired')
  const editable = !item.archivedAt
  const unit = item.units.find((u) => u.id === open?.id)
  const row = (u: Unit) => (
    <UnitRow
      key={u.id} unit={u} away={u.status === 'in_service' ? item.bookings.find((b) => b.unitId === u.id && b.status === 'confirmed' && b.gearOutAt <= now) : undefined}
      onOpen={editable ? (dialog) => { router.refresh(); setOpen({ id: u.id, dialog }) } : undefined} // the dialogs judge by the latest bookings
    />
  )
  return (
    <Panel aria-labelledby="stock" className="self-start">
      <SectionHeader
        title={<span id="stock">{t('units.title')}</span>} actions={editable && item.units.length > 0 && <AddUnits itemId={item.id} labels={item.units.map((u) => u.assetLabel)} />}
      >
        {current.length > 0 ? t('units.summary', { total: current.length, out: current.filter((u) => u.status === 'out_of_service').length }) : item.units.length > 0 && t('stock.allRetired')}
      </SectionHeader>
      {item.units.length === 0 && (
        <>
          <p className="font-medium">{t('stock.none')}</p>
          {editable && (
            <>
              <p className="mt-1 max-w-prose text-soft">{t('units.emptyText')}</p>
              <div className="mt-4 flex flex-wrap gap-2"><AddUnits itemId={item.id} labels={[]} />{!item.used && <ToBulkButton id={item.id} />}</div>
            </>
          )}
        </>
      )}
      {current.length > 0 && (
        <>
          <div aria-hidden className={`${columns} pb-1.5 text-soft max-sm:hidden`}>
            <span>{t('units.label')}</span><span>{t('units.serial')}</span><span>{t('units.condition')}</span><span>{t('units.status')}</span>
          </div>
          <ul>{current.map(row)}</ul>
        </>
      )}
      {retired.length > 0 && (
        <details className="border-t border-line">
          <summary className="flex tap items-center font-medium text-blue">{t('units.retiredList', { count: retired.length })}</summary>
          <ul>{retired.map(row)}</ul>
        </details>
      )}
      {open && unit && <UnitDialogs dialog={open.dialog} unit={unit} bookings={item.bookings.filter((b) => b.unitId === unit.id)} onSaved={(saved) => setSaved({ units: item.units.map((u) => (u.id === unit.id ? { ...u, ...saved } : u)) })} onClose={() => setOpen(null)} />}
    </Panel>
  )
}
