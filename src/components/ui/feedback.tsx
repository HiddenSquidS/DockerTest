import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

const tones = {
  info: { box: 'bg-congo-pale', icon: Info },
  warn: { box: 'bg-wait-pale text-wait-ink', icon: TriangleAlert },
  error: { box: 'bg-stop-pale text-stop', icon: CircleAlert },
  success: { box: 'bg-go-pale text-go', icon: CircleCheck },
}

/** A message inside the page. Errors are announced at once, the rest politely. */
export function Notice({ tone = 'info', title, children, action, className }: {
  tone?: keyof typeof tones
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
  className?: string
}) {
  const { box, icon: Icon } = tones[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-3 rounded-panel px-4 py-3', box, className)}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div>{children}</div>}
        {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  )
}

const tags = {
  tentative: 'tentative-fill',
  confirmed: 'bg-congo text-white',
  cancelled: 'bg-line text-soft line-through',
  gearStillOut: 'bg-wait text-ink',
  calledOff: 'bg-line text-ink',
  wait: 'bg-wait text-ink',
  go: 'bg-go text-white',
  stop: 'bg-stop text-white',
  plain: 'border border-line bg-paper text-ink',
}

/** A state in one or two words. The word carries the meaning; colour only helps. */
export const Tag = ({ look = 'plain', children, className }: { look?: keyof typeof tags; children: ReactNode; className?: string }) => (
  <span className={cn('inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-sm leading-5 font-semibold whitespace-nowrap', tags[look], className)}>{children}</span>
)

/** Nothing here yet: says what belongs here and how to add it. */
export const Empty = ({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) => (
  <div className="rounded-panel border border-dashed border-field px-6 py-10">
    <p className="font-condensed text-xl font-semibold">{title}</p>
    {children && <p className="mt-1 max-w-prose text-soft">{children}</p>}
    {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
  </div>
)
