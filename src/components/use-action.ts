'use client'
import { unstable_isUnrecognizedActionError as isFromOlderVersion, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import type { ActionResult } from '@/lib/action'

export type Failure = Extract<ActionResult<unknown>, { ok: false }>

/** A Server Action without an answer: no connection, or the app was updated while this page was open (FR-PWA-4). */
export const failureOf = (error: unknown): Failure => ({ ok: false, error: isFromOlderVersion(error) ? 'app_updated' : 'unexpected' })

/**
 * Runs a Server Action from a button or form. While it runs `busy` is true. On success it shows `done` as a toast and
 * refreshes the page data. On failure `failure` holds the code and `message` its text, to be shown in a <Notice>;
 * typed input is kept. Pass `toastErrors` for buttons with no place for a notice, `onFail` to do more than show it.
 */
export function useAction<I, T>(run: (input: I) => Promise<ActionResult<T>>, options: { done?: string; onDone?: (data: T) => void; onFail?: (failure: Failure) => void; toastErrors?: boolean } = {}) {
  const t = useTranslations('errors')
  const router = useRouter()
  const [busy, start] = useTransition()
  const [failure, setFailure] = useState<Failure | null>(null)
  const text = (f: Failure) => t(f.error)

  const submit = (input: I) =>
    start(async () => {
      let result: ActionResult<T>
      try {
        result = await run(input)
      } catch (error) {
        result = failureOf(error)
        if (!navigator.onLine) toast.error(t('offline'))
      }
      if (result.ok) {
        setFailure(null)
        if (options.done) toast.success(options.done)
        options.onDone?.(result.data)
        router.refresh()
      } else {
        setFailure(result)
        options.onFail?.(result)
        if (options.toastErrors) toast.error(text(result))
      }
    })
  return { submit, busy, failure, message: failure ? text(failure) : null, clear: () => setFailure(null) }
}
