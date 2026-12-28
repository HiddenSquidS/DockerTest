'use client'
import { Search } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { Loading } from '@/components/loading'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { useFilter } from '@/components/use-filter'
import { itemGroups, unitStatuses } from './schemas'

const WAIT = 250
const keys = ['q', 'group', 'category', 'status', 'archived'] as const
type Chosen = Record<(typeof keys)[number], string>
const none: Chosen = { q: '', group: '', category: '', status: '', archived: '' }

export function Filters({ categories }: { categories: { id: string; name: string }[] }) {
  const t = useTranslations('inventory')
  const router = useRouter()
  const path = usePathname()
  const params = useSearchParams()
  const { shown, choose, opening } = useFilter<Chosen>(Object.fromEntries(keys.map((key) => [key, params.get(key) ?? ''])) as Chosen, (next, how) => {
    const query = new URLSearchParams(Object.entries(next).filter(([, value]) => value))
    router[how](query.size ? `${path}?${query}` : path, { scroll: false })
  })
  // While typing, the address follows the field a moment later. Otherwise the field follows the address.
  const [typed, setTyped] = useState('')
  const [typing, setTyping] = useState(false)
  const text = typing || typed.trim() === shown.q ? typed : shown.q
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  function go(change: Partial<Chosen>, how: 'push' | 'replace') {
    clearTimeout(timer.current)
    choose({ q: text.trim(), ...change }, how)
    setTyping(false)
  }
  function type(value: string) {
    setTyped(value)
    setTyping(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => go({ q: value.trim() }, 'replace'), WAIT)
  }
  const select = (key: keyof Chosen, label: string, first: string, options: [string, string][]) => (
    <Select key={key} aria-label={label} className="truncate max-sm:pr-6 max-sm:pl-2" value={shown[key]} onChange={(e) => go({ [key]: e.target.value }, 'push')}>
      <option value="">{first}</option>
      {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </Select>
  )
  return (
    <form role="search" aria-label={t('list.searchLabel')} onSubmit={(e) => { e.preventDefault(); go({}, 'replace') }} className="mb-4 grid gap-2">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-soft" />
        <Input type="search" aria-label={t('list.searchLabel')} placeholder={t('list.search')} value={text} onChange={(e) => type(e.target.value)} className="pl-10" />
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {select('group', t('list.group'), t('list.allGroups'), itemGroups.map((g) => [g, t(`group.${g}`)]))}
        {select('category', t('list.category'), t('list.allCategories'), categories.map((c) => [c.id, c.name]))}
        {select('status', t('list.status'), t('list.anyStatus'), unitStatuses.map((s) => [s, t(`status.${s}`)]))}
        {select('archived', t('list.show'), t('list.current'), [['1', t('list.archived')]])}
      </div>
      {keys.some((key) => shown[key]) && (
        <Button size="small" variant="quiet" className="-ml-3 justify-self-start" onClick={() => go(none, 'push')}>{t('list.clear')}</Button>
      )}
      {opening && <Loading />}
    </form>
  )
}
