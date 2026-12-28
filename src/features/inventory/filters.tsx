'use client'
import { Search } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'
import { itemGroups, unitStatuses } from './schemas'

const WAIT = 250

/** Search and filters live in the address, so Back works and a link shows the same list. */
export function Filters({ categories }: { categories: { id: string; name: string }[] }) {
  const t = useTranslations('inventory')
  const router = useRouter()
  const path = usePathname()
  const params = useSearchParams()
  const inAddress = params.get('q') ?? ''
  const [text, setText] = useState(inAddress)
  const [known, setKnown] = useState(inAddress)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  // Back, or "Clear filters": the field follows the address. While typing, the address follows the field.
  if (inAddress !== known) {
    setKnown(inAddress)
    if (inAddress !== text.trim()) setText(inAddress)
  }

  function go(change: Record<string, string>, how: 'push' | 'replace') {
    clearTimeout(timer.current)
    const next = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries({ q: text.trim(), ...change, page: '' })) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    router[how](next.size ? `${path}?${next}` : path, { scroll: false })
  }
  function type(value: string) {
    setText(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => go({ q: value.trim() }, 'replace'), WAIT)
  }
  const select = (key: string, label: string, first: string, options: [string, string][]) => (
    <Select key={key} aria-label={label} className="truncate max-sm:pr-6 max-sm:pl-2" value={params.get(key) ?? ''} onChange={(e) => go({ [key]: e.target.value }, 'push')}>
      <option value="">{first}</option>
      {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </Select>
  )
  const active = ['q', 'group', 'category', 'status', 'archived'].some((key) => params.get(key))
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
      {active && (
        <Button size="small" variant="quiet" className="-ml-3 justify-self-start" onClick={() => { clearTimeout(timer.current); setText(''); router.push(path, { scroll: false }) }}>{t('list.clear')}</Button>
      )}
    </form>
  )
}
