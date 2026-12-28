import { useId, type ComponentProps, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

const control =
  'w-full min-h-11 rounded-control border border-field bg-paper px-3 py-2 text-ink placeholder:text-soft disabled:bg-floor disabled:text-soft aria-invalid:border-stop aria-invalid:border-2'

export const Input = ({ className, ...props }: ComponentProps<'input'>) => <input className={cn(control, className)} {...props} />
export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => <textarea rows={3} className={cn(control, className)} {...props} />
export const Select = ({ className, ...props }: ComponentProps<'select'>) => <select className={cn(control, 'pr-8', className)} {...props} />

export function Checkbox({ label, hint, className, ...props }: ComponentProps<'input'> & { label: ReactNode; hint?: ReactNode }) {
  return (
    <label className={cn('flex min-h-11 items-start gap-3 py-2', className)}>
      <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-congo" {...props} />
      <span>
        {label}
        {hint && <span className="block text-base text-soft">{hint}</span>}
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
      <label htmlFor={id} className="font-semibold">
        {label} {optional && <span className="font-normal text-soft">({optional})</span>}
      </label>
      {children({ id, 'aria-describedby': described, 'aria-invalid': error ? true : undefined })}
      {hint && <p id={`${id}-hint`} className="text-base text-soft">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-base font-medium text-stop">{error}</p>}
    </div>
  )
}
