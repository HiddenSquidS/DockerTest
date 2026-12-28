import { useTranslations } from 'next-intl'
import { formatRange } from '@/lib/time'
import type { StockItem } from './queries'

/** The tentative events that also want some gear: by name, or "another event" and when for those the manager may not see (BR-18). */
export function usePlanNames(timeZone: string) {
  const t = useTranslations('gear.picker')
  return ({ wantedBy, hiddenPlans }: Pick<StockItem, 'wantedBy' | 'hiddenPlans'>) => [...wantedBy, ...hiddenPlans.map((w) => t('anotherEvent', { times: formatRange(w.out, w.back, timeZone) }))]
}
