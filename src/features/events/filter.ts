import { cleanText } from '@/lib/text'

export type EventsFilter = { view: 'upcoming' | 'past' | 'month'; search: string; cancelled: boolean; team: string; page: number; month?: string }

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? ''

/** What the address of the events page asks for. Anything odd in it falls back to the ordinary list. */
export function readFilter(query: Record<string, string | string[] | undefined>): EventsFilter {
  const view = one(query.view)
  const month = one(query.month)
  return {
    view: view === 'past' || view === 'month' ? view : 'upcoming',
    search: cleanText(one(query.q)).slice(0, 100),
    cancelled: one(query.cancelled) === '1',
    team: /^[0-9a-f-]{36}$/.test(one(query.team)) ? one(query.team) : '',
    page: Math.min(1000, Math.max(1, Number.parseInt(one(query.page), 10) || 1)),
    month: /^20\d{2}-(0[1-9]|1[0-2])$/.test(month) ? month : undefined,
  }
}

/** The address for a filter, with changes. Another choice starts at the first page again. */
export function eventsHref(filter: EventsFilter, change: Partial<EventsFilter> = {}) {
  const f = { ...filter, page: 1, ...change }
  const query = new URLSearchParams()
  if (f.view !== 'upcoming') query.set('view', f.view)
  if (f.view === 'month' && f.month) query.set('month', f.month)
  if (f.search) query.set('q', f.search)
  if (f.cancelled) query.set('cancelled', '1')
  if (f.team) query.set('team', f.team)
  if (f.page > 1) query.set('page', String(f.page))
  return `/events${query.size ? `?${query}` : ''}`
}

/** "2026-12", 1 is "2027-01" */
export function shiftMonth(month: string, by: number): string {
  const [year, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, m - 1 + by, 1)).toISOString().slice(0, 7)
}
