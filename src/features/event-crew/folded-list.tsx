'use client'
import { useTranslations } from 'next-intl'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

/** A long list that shows only the rows to `keep` until asked for all. */
export function FoldedList({ rows, keep, className }: { rows: ReactNode[]; keep: boolean[]; className?: string }) {
  const t = useTranslations('crew.shift')
  const [open, setOpen] = useState(false)
  return (
    <div>
      <ul className={className}>{open ? rows : rows.filter((_, i) => keep[i])}</ul>
      {keep.includes(false) && <Button variant="secondary" size="small" className="mt-2" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('showFewer') : t('showAll', { count: rows.length })}</Button>}
    </div>
  )
}
