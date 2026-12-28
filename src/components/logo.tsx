import { cn } from '@/lib/cn'

/** Three strips: the timeline drawn on every event. `first`: colour of the first one, for a dark ground. */
export const Mark = ({ className, first = '#171717' }: { className?: string; first?: string }) => (
  <svg viewBox="0 0 32 32" aria-hidden className={cn('size-8', className)}>
    <rect x="3" y="5" width="26" height="6" rx="2" fill={first} />
    <rect x="9" y="13" width="14" height="6" rx="2" fill="#2563eb" />
    <rect x="3" y="21" width="19" height="6" rx="2" fill="#a3a3a3" />
  </svg>
)
