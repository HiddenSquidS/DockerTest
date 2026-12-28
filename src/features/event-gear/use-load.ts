'use client'
import { useState, useTransition } from 'react'
import { failureOf } from '@/components/use-action'
import type { ActionResult } from '@/lib/action'
import type { ErrorCode } from '@/lib/errors'

/** Fetches what a dialog shows, when it is opened. Unlike useAction() it changes nothing, so the page is not refreshed. */
export function useLoad<I, T>(run: (input: I) => Promise<ActionResult<T>>) {
  const [busy, start] = useTransition()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ErrorCode | null>(null)
  const load = (input: I) =>
    start(async () => {
      setError(null)
      const result = await run(input).catch(failureOf)
      if (result.ok) setData(result.data)
      else setError(result.error)
    })
  return { data, setData, error, busy, load }
}
