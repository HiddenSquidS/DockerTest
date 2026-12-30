import { Search } from 'lucide-react'
import { useId, type ComponentProps, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

const control =
  'w-full min-h-10 pointer-coarse:min-h-11 rounded-input border border-field bg-paper px-3 py-2 text-base text-ink pointer-fine:text-sm text-ellipsis placeholder:text-soft enabled:hover:border-ink focus:border-ink disabled:bg-floor disabled:text-soft aria-invalid:border-stop aria-invalid:border-2'

export const Input = ({ className, ...props }: ComponentProps<'input'>) => <input className={cn(control, className)} {...props} />
export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => <textarea rows={3} className={cn(control, className)} {...props} />
export const Select = ({ className, ...props }: ComponentProps<'select'>) => <select className={cn(control, 'chevron appearance-none truncate pr-9', className)} {...props} />

export const SearchInput = ({ className, ...props }: ComponentProps<'input'>) => (
  <div className={cn('relative w-full', className)}>
    <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-soft" />
    <Input type="search" className="pl-9" {...props} />
  </div>
)

export function Checkbox({ label, hint, className, ...props }: ComponentProps<'input'> & { label: ReactNode; hint?: ReactNode }) {
  return (
    <label className={cn('flex tap items-start gap-3 py-2', className)}>
      <input type="checkbox" className="mt-[0.15em] size-[1.15em] shrink-0 accent-ink" {...props} />
      <span>
        {label}
        {hint && <span className="block text-sm text-soft">{hint}</span>}
      </span>
    </label>
  )
}

type FieldIds = { id: string; 'aria-describedby': string | undefined; 'aria-invalid': true | undefined }

/** Label, control, hint and error, tied together for screen readers: <Field label="Name">{(p) => <Input {...p} />}</Field> */
export function Field({ label, hint, error, optional, className, children }: {
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  /** Text for "optional"; required fields carry no mark. */
  optional?: ReactNode
  className?: string
  children: (props: FieldIds) => ReactNode
}) {
  const id = useId()
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <label htmlFor={id} className="font-medium">
        {label} {optional && <span className="font-normal text-soft">({optional})</span>}
      </label>
      {children({ id, 'aria-describedby': described, 'aria-invalid': error ? true : undefined })}
      {hint && <p id={`${id}-hint`} className="text-sm text-soft">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-sm font-medium text-stop-ink">{error}</p>}
    </div>
  )
}
