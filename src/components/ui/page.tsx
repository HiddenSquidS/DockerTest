import { ArrowLeft } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import Link from '../link'

/** Top of every page: where it belongs, its name, what can be done. */
export function PageHeader({ title, back, children, actions }: {
  title: ReactNode
  back?: { href: string; label: string }
  children?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="mb-6">
      {back && (
        <Link href={back.href} className="-ml-1 mb-1 inline-flex tap items-center gap-1.5 px-1 text-soft hover:text-ink">
          <ArrowLeft aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{back.label}</span>
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="wrap-anywhere">{title}</h1>
          {children && <div className="mt-1 text-soft">{children}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </header>
  )
}

/** A white card with a thin line around it. For lists and forms; do not nest. */
export const Panel = ({ className, ...props }: ComponentProps<'section'>) => <section className={cn('rounded-panel border border-line bg-paper p-[min(1rem,5vw)] sm:p-5', className)} {...props} />

export const SectionHeader = ({ title, children, actions, className }: { title: ReactNode; children?: ReactNode; actions?: ReactNode; className?: string }) => (
  <div className={cn('mb-4 flex flex-wrap items-center justify-between gap-3', className)}>
    <div>
      <h2>{title}</h2>
      {children && <p className="mt-0.5 text-soft">{children}</p>}
    </div>
    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
  </div>
)
