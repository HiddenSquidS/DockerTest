'use client'
import { useRef, useState, useTransition } from 'react'
import type { ActionResult } from '@/lib/action'
import type { ErrorCode } from '@/lib/errors'
import { loaded } from '@/lib/send-action'

/** Fetches what a dialog shows, when it is opened. Unlike useAction() it changes nothing, so the page is not refreshed. */
export function useLoad<I, T>(run: (input: I) => Promise<ActionResult<T>>) {
  const [busy, start] = useTransition()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ErrorCode | null>(null)
  const latest = useRef(0)
  const load = (input: I) =>
    start(async () => {
      const mine = ++latest.current
      setError(null)
      const result = await loaded(run(input))
      if (mine !== latest.current) return
      if (result.ok) setData(result.data)
      else setError(result.error)
    })
  /** The same again, behind what is shown, because a refusal says that it has changed. Without an answer the old stays. */
  const update = async (input: I) => {
    const mine = ++latest.current
    const result = await loaded(run(input))
    if (result.ok && mine === latest.current) setData(result.data)
  }
  return { data, setData, error, busy, load, update }
}
