'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import type { ActionResult } from '@/lib/action'
import { forgetUnanswered, isUpdated } from '@/lib/send-action'
import { somethingTyped } from './leave'

/** As long as it takes to read a short message */
const READ_MS = 3000

export type Failure = Extract<ActionResult<unknown>, { ok: false }>

/**
 * Runs an action from a button or form. While it runs `busy` is true. On success it shows `done` as a toast and
 * refreshes the page data. On failure `failure` holds the code and `message` its text, to be shown in a <Notice>;
 * typed input is kept. Pass `toastErrors` for buttons with no place for a notice, `onFail` to do more than show it.
 * Someone who has left the page or closed the dialog meanwhile gets a toast and stays where they are.
 */
export function useAction<I, T>(run: (input: I) => Promise<ActionResult<T>>, options: { done?: string | ((data: T) => string); onDone?: (data: T) => void; onFail?: (failure: Failure) => void; toastErrors?: boolean } = {}) {
  const t = useTranslations('errors')
  const common = useTranslations('common')
  const router = useRouter()
  // Only the refresh is a transition: during one, React holds back every other page change.
  const [sending, setSending] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const [failure, setFailure] = useState<Failure | null>(null)
  const mounted = useRef(true)
  const inFlight = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const refresh = () => {
    if (!isUpdated()) return startRefresh(() => router.refresh())
    // This would load the whole page again: what was typed in another form on it, or an open dialog, would be gone
    // (FR-PWA-4). So a while later, when the message that something was saved has been read.
    setTimeout(() => {
      if (somethingTyped() || document.querySelector('[role=dialog], [aria-busy=true]')) toast(common('updated'), { id: 'updated', duration: 20_000, action: { label: common('reload'), onClick: () => location.reload() } })
      else startRefresh(() => router.refresh())
    }, READ_MS)
  }

  const submit = async (input: I) => {
    if (inFlight.current) return
    inFlight.current = true
    const [page, pressed] = [location.pathname, document.activeElement]
    setSending(true)
    let result: ActionResult<T>
    try {
      result = await run(input)
    } finally {
      inFlight.current = false
      if (mounted.current) setSending(false)
    }
    const here = location.pathname === page
    const buttonGone = pressed !== null && pressed !== document.body && pressed !== document.documentElement && !pressed.isConnected
    const seen = here && mounted.current && !buttonGone // else the place of `message` is gone too
    if (result.ok) {
      forgetUnanswered()
      if (mounted.current) setFailure(null)
      // Opened again meanwhile: `onDone` would close that dialog and lose what was typed in it.
      const goOn = seen || (here && !document.querySelector('[role=dialog]'))
      const label = typeof options.done === 'function' ? options.done(result.data) : options.done
      const done = result.repeated ? t('already_saved') : (goOn ? label : (typeof options.done === 'string' ? options.done : common('saved')))
      if (done) toast.success(done)
      if (goOn) options.onDone?.(result.data)
      refresh()
    } else {
      if (mounted.current) setFailure(result)
      if (seen) options.onFail?.(result)
      if (!seen || options.toastErrors) toast.error(t(result.error), { duration: 10_000 })
      if (result.error === 'already_saved') refresh()
    }
  }
  return { submit, busy: sending || refreshing, failure, message: failure ? t(failure.error) : null, clear: () => setFailure(null) }
}
