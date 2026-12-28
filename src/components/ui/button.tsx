import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'
import Link from '../link'

const variants = {
  primary: 'bg-congo text-white hover:bg-congo-deep',
  secondary: 'bg-paper text-congo border border-congo hover:bg-congo-pale',
  quiet: 'text-congo hover:bg-congo-pale',
  accept: 'bg-go text-white hover:brightness-90',
  danger: 'bg-paper text-stop border border-stop hover:bg-stop-pale',
}
type Look = { variant?: keyof typeof variants; size?: 'normal' | 'small' }

// 44 px high on touch screens in both sizes (NFR-8).
const look = ({ variant = 'primary', size = 'normal' }: Look, className?: string) =>
  cn(
    'inline-flex items-center justify-center gap-2 rounded-control font-semibold whitespace-nowrap transition-colors',
    'disabled:opacity-50 disabled:pointer-events-none aria-busy:opacity-70 [&_svg]:size-[1.15em] [&_svg]:shrink-0 pointer-coarse:min-h-11',
    size === 'small' ? 'min-h-9 px-3 text-base' : 'min-h-11 px-5',
    variants[variant],
    className,
  )

/** While `busy` it ignores clicks but stays enabled: a disabled button loses the keyboard focus. */
export function Button({ variant, size, className, busy, type = 'button', ...props }: ComponentProps<'button'> & Look & { busy?: boolean }) {
  const waiting = busy && { disabled: false, 'aria-busy': true, 'aria-disabled': true, onClick: (e: React.MouseEvent) => e.preventDefault() }
  return <button type={type} className={look({ variant, size }, className)} {...props} {...waiting} />
}
export function ButtonLink({ variant, size, className, ...props }: ComponentProps<typeof Link> & Look) {
  // To a part of this page: Next's link does nothing if the address already ends in it.
  if (typeof props.href === 'string' && props.href.startsWith('#')) return <a href={props.href} aria-label={props['aria-label']} className={look({ variant, size }, className)}>{props.children}</a>
  return <Link className={look({ variant, size }, className)} {...props} />
}
