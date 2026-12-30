'use client'
import { useRef } from 'react'
import { useAction } from '@/components/use-action'
import type { ActionResult } from '@/lib/action'
import type { Overlap } from './overlaps'

/**
 * useAction() for changes that can put someone on two shifts at once. The server refuses the first try and lists the
 * overlaps; `allow` sends the same change again with a permission for exactly those.
 */
export function useCrewAction<I extends object, T>(
  run: (input: I & { allowed?: string[] }) => Promise<ActionResult<T>>,
  options: { done?: string | ((data: T) => string); onDone?: (data: T) => void },
) {
  const { submit, failure, ...action } = useAction(run, options)
  const last = useRef<I>(null)
  const overlaps = failure?.error === 'overlap_needs_confirmation' ? (failure.details?.overlaps as Overlap[]) : null
  return {
    ...action,
    failure,
    message: overlaps ? null : action.message,
    overlaps,
    submit: (input: I) => {
      last.current = input
      submit(input)
    },
    allow: () => last.current && overlaps && submit({ ...last.current, allowed: overlaps.map((o) => o.key) }),
  }
}
