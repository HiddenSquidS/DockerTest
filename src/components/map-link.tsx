'use client'
import { MapPin } from 'lucide-react'
import { useSyncExternalStore, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

const never = () => () => {}

/** Opens an address in the phone's own map app: Apple Maps on Apple devices, Google Maps elsewhere. */
export function MapLink({ address, label, className, children }: { address: string; label?: string; className?: string; children: ReactNode }) {
  const apple = useSyncExternalStore(never, () => /iPhone|iPad|Macintosh/.test(navigator.userAgent), () => false)
  const query = encodeURIComponent(address)
  return (
    <a href={apple ? `https://maps.apple.com/?q=${query}` : `https://www.google.com/maps/search/?api=1&query=${query}`} target="_blank" rel="noreferrer" aria-label={label} className={cn('inline-flex tap items-center gap-2 font-medium text-blue underline underline-offset-4 wrap-anywhere', className)}>
      <MapPin aria-hidden className="size-5 shrink-0" /> {children}
    </a>
  )
}
