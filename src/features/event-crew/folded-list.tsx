'use client'
import { useTranslations } from 'next-intl'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'

/** A long list. Rows marked data-folded show only when asked for, and on paper, where nobody can ask. */
export function FoldedList({ rows, folded, className }: { rows: ReactNode[]; folded: boolean; className?: string }) {
  const t = useTranslations('crew.shift')
  const [open, setOpen] = useState(false)
  return (
    <div>
      <ul className={cn(className, !open && 'not-print:[&>[data-folded]]:hidden')}>{rows}</ul>
      {folded && <Button variant="secondary" size="small" className="mt-2" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('showFewer') : t('showAll', { count: rows.length })}</Button>}
    </div>
  )
}
