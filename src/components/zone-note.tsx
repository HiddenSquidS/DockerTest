'use client'
import { useTranslations } from 'next-intl'
import { useSyncExternalStore } from 'react'
import { cn } from '@/lib/cn'
import { toLocal } from '@/lib/time'

const never = () => () => {}
const nice = (timeZone: string) => timeZone.replaceAll('_', ' ')
type Props = { timeZone: string; at: Date }

/** Whether this device's clock shows another time at that moment */
const useDiffers = ({ timeZone, at }: Props) =>
  useSyncExternalStore(never, () => toLocal(at, timeZone) !== toLocal(at, Intl.DateTimeFormat().resolvedOptions().timeZone), () => false)

/**
 * Names the event's time zone if this device's clock shows another time at that moment (FR-EVT-2). Else nothing.
 * `others`: it stands above a list in which some lines name a zone of their own.
 */
export function ZoneNote({ others = false, className, ...props }: Props & { others?: boolean; className?: string }) {
  const t = useTranslations('common.time')
  return useDiffers(props) ? <p className={cn('text-soft', className)}>{t(others ? 'zoneOthers' : 'zone', { zone: nice(props.timeZone) })}</p> : null
}

/** The same for one line of a list: only the name of the zone, to stand beside the time. */
export const ZoneName = (props: Props) => (useDiffers(props) ? <span data-zone className="font-normal text-soft"> {nice(props.timeZone)}</span> : null)
