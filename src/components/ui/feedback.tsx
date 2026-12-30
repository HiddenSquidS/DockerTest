import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

const tones = {
  info: { box: 'border-line bg-floor/60', icon: Info },
  warn: { box: 'border-wait/40 bg-wait-pale/50 text-wait-ink', icon: TriangleAlert },
  error: { box: 'border-stop/25 bg-stop-pale/50 text-stop-ink', icon: CircleAlert },
  success: { box: 'border-go/25 bg-go-pale/50 text-go-ink', icon: CircleCheck },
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
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-3 rounded-panel border px-4 py-3', box, className)}>
      <Icon aria-hidden className="mt-[0.2em] size-[1.15em] shrink-0" />
      <div className="min-w-0 flex-1 wrap-anywhere">
        {title && <p className="font-medium">{title}</p>}
        {children && <div>{children}</div>}
        {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  )
}

const tags = {
  tentative: 'border-dashed border-field bg-paper text-ink',
  confirmed: 'bg-blue-pale text-blue-deep',
  cancelled: 'bg-floor text-soft line-through',
  gearStillOut: 'bg-wait-pale text-wait-ink',
  calledOff: 'bg-floor text-ink',
  wait: 'bg-wait-pale text-wait-ink',
  go: 'bg-go-pale text-go-ink',
  stop: 'bg-stop-pale text-stop-ink',
  plain: 'border-line bg-paper text-ink',
}

/** A state in one or two words. The word carries the meaning; colour only helps. */
export const Tag = ({ look = 'plain', children, className }: { look?: keyof typeof tags; children: ReactNode; className?: string }) => (
  <span className={cn('inline-flex items-center gap-1.5 rounded-full border border-transparent px-2.5 py-0.5 text-xs leading-4.5 font-medium whitespace-nowrap',
    'before:size-1.5 before:rounded-full before:bg-current has-[svg]:before:hidden', tags[look], className)}>{children}</span>
)

/** Nothing here yet: says what belongs here and how to add it. */
export const Empty = ({ title, children, action, heading = false }: { title: ReactNode; children?: ReactNode; action?: ReactNode; heading?: boolean }) => {
  const Title = heading ? 'h1' : 'p'
  return (
    <div className="rounded-panel bg-floor/60 px-6 py-8">
      <Title className="text-lg font-medium">{title}</Title>
      {children && <p className="mt-1 max-w-prose text-soft">{children}</p>}
      {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
    </div>
  )
}
