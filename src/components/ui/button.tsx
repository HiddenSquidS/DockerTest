import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'
import Link from '../link'

const variants = {
  primary: 'border border-black bg-black text-white shadow-button hover:bg-ink hover:ring-4 hover:ring-line',
  secondary: 'border border-line bg-paper text-ink shadow-button hover:bg-floor',
  quiet: 'text-ink hover:bg-floor',
  danger: 'border border-line bg-paper text-stop-ink shadow-button hover:border-stop-pale hover:bg-stop-pale',
}
type Look = { variant?: keyof typeof variants; size?: 'normal' | 'small' }

/** For what looks like a button and is something else. 44 px high on touch screens in both sizes (NFR-8). */
export const look = ({ variant = 'primary', size = 'normal' }: Look, className?: string) =>
  cn(
    'inline-flex items-center justify-center gap-2 rounded-control py-1 text-center text-sm font-medium transition-[color,background-color,border-color,box-shadow] sm:whitespace-nowrap print:hidden',
    'disabled:opacity-50 disabled:pointer-events-none aria-busy:opacity-70 [&_svg]:size-4 [&_svg]:shrink-0 pointer-coarse:min-h-11 pointer-coarse:text-base',
    size === 'small' ? 'min-h-8 px-[min(0.75rem,5vw)]' : 'min-h-10 px-[min(1rem,5vw)]',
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
