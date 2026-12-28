import { useTranslations } from 'next-intl'
import Link from '@/components/link'
import type { ListedItem } from './queries'

const FOUND = 3

function Stock({ item }: { item: ListedItem }) {
  const t = useTranslations('inventory.stock')
  if (item.tracking === 'bulk') return t('pieces', { count: item.bulkQuantity ?? 0 })
  if (item.outOfService) return t.rich('unitsOut', { count: item.units, out: item.outOfService, stop: (text) => <span className="text-stop">{text}</span> })
  if (item.units) return t('units', { count: item.units })
  return <span className="text-soft">{t(item.retired ? 'allRetired' : 'none')}</span>
}

/** One row per item: what it is, its group and category, and its stock at a glance. */
export function ItemList({ items }: { items: ListedItem[] }) {
  const t = useTranslations('inventory')
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => (
        <li key={item.id} className="relative flex flex-wrap justify-between gap-x-6 px-4 py-3 hover:bg-floor sm:grid sm:grid-cols-[1fr_11rem_13rem] sm:items-center sm:px-6">
          <div className="w-full min-w-0">
            <Link href={`/inventory/${item.id}`} className="font-semibold break-words after:absolute after:inset-0">{item.name}</Link>
            {(item.brand || item.model) && <p className="break-words text-soft">{[item.brand, item.model].filter(Boolean).join(' ')}</p>}
            {item.found.length > 0 && (
              <p className="mt-0.5 break-words">
                {item.found.slice(0, FOUND).map((u) => [u.assetLabel, u.serialNumber, u.status !== 'in_service' && t(`status.${u.status}`)].filter(Boolean).join(', ')).join('; ')}
                {item.found.length > FOUND && ` ${t('list.foundMore', { count: item.found.length - FOUND })}`}
              </p>
            )}
          </div>
          <p className="min-w-0 break-words text-soft">{[t(`group.${item.itemGroup}`), item.category].filter(Boolean).join(', ')}</p>
          <p className="num font-condensed text-lg leading-7 font-semibold sm:text-right"><Stock item={item} /></p>
        </li>
      ))}
    </ul>
  )
}
