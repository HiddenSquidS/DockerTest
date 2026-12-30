'use client'
import { useEffect, useState } from 'react'
import type { FieldValues, UseFormReturn } from 'react-hook-form'

/** What the page shows, with what was saved here a moment ago, until the page is read again. */
export function useLatest<T extends object>(shown: T): [T, (saved: Partial<T>) => void] {
  const [saved, setSaved] = useState<{ before: T; values: Partial<T> } | null>(null)
  return [saved?.before === shown ? { ...shown, ...saved.values } : shown, (values) => setSaved({ before: shown, values })]
}

/** When the page is read again while a form is open, the form takes the new values, unless something was typed by then. */
export function useFollow<T extends FieldValues>({ formState: { isDirty }, getValues, reset }: UseFormReturn<T>, values: T) {
  const latest = JSON.stringify(values)
  useEffect(() => {
    if (!isDirty && JSON.stringify(getValues()) !== latest) reset(JSON.parse(latest) as T)
  }, [latest, isDirty, getValues, reset])
}
