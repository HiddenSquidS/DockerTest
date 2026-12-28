import { cn } from '@/lib/cn'

/** Three strips of stage tape: the timeline drawn on every event. */
export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" aria-hidden className={cn('size-8', className)}>
    <rect x="3" y="5" width="26" height="6" rx="1" fill="#fff" />
    <rect x="9" y="13" width="14" height="6" rx="1" fill="#ffd21f" />
    <rect x="3" y="21" width="19" height="6" rx="1" fill="#a99bf5" />
  </svg>
)
