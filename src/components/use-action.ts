'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import type { ActionResult } from '@/lib/action'
import { forgetUnanswered } from '@/lib/send-action'

export type Failure = Extract<ActionResult<unknown>, { ok: false }>

/**
 * Runs an action from a button or form. While it runs `busy` is true. On success it shows `done` as a toast and
 * refreshes the page data. On failure `failure` holds the code and `message` its text, to be shown in a <Notice>;
 * typed input is kept. Pass `toastErrors` for buttons with no place for a notice, `onFail` to do more than show it.
 * Someone who has left the page or closed the dialog meanwhile gets a toast and stays where they are.
 */
export function useAction<I, T>(run: (input: I) => Promise<ActionResult<T>>, options: { done?: string; onDone?: (data: T) => void; onFail?: (failure: Failure) => void; toastErrors?: boolean } = {}) {
  const t = useTranslations('errors')
  const common = useTranslations('common')
  const router = useRouter()
  // Only the refresh is a transition: during one, React holds back every other page change.
  const [sending, setSending] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const [failure, setFailure] = useState<Failure | null>(null)
  const refresh = () => startRefresh(() => router.refresh())

  const submit = async (input: I) => {
    const [page, pressed] = [location.pathname, document.activeElement]
    setSending(true)
    const result = await run(input)
    setSending(false)
    const here = location.pathname === page
    const seen = here && pressed?.isConnected // else the place of `message` is gone too
    if (result.ok) {
      forgetUnanswered()
      setFailure(null)
      // Opened again meanwhile: `onDone` would close that dialog and lose what was typed in it.
      const goOn = seen || (here && !document.querySelector('[role=dialog]'))
      const done = result.repeated ? t('already_saved') : (options.done ?? (goOn ? null : common('saved')))
      if (done) toast.success(done)
      if (goOn) options.onDone?.(result.data)
      refresh()
    } else {
      setFailure(result)
      if (seen) options.onFail?.(result)
      if (!seen || options.toastErrors) toast.error(t(result.error), { duration: 10_000 })
      if (result.error === 'already_saved') refresh()
    }
  }
  return { submit, busy: sending || refreshing, failure, message: failure ? t(failure.error) : null, clear: () => setFailure(null) }
}
