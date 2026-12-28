'use client'
import { useEffect, useOptimistic, useRef, useTransition } from 'react'

/**
 * Filters that live in the address, so that Back works and a link shows the same list. A choice counts at once, also
 * while the page for it is still on its way, so a second one adds to the first. `open` changes the address; if it returns
 * a promise, the choice is kept until that is done.
 */
export function useFilter<F extends object>(inAddress: F, open: (next: F, how: 'push' | 'replace') => void | Promise<void>) {
  const [opening, start] = useTransition()
  const [shown, setShown] = useOptimistic(inAddress)
  const pushing = useRef(false)
  useEffect(() => {
    if (!opening) pushing.current = false
  }, [opening])
  const choose = (change: Partial<F>, how: 'push' | 'replace' = 'push') => {
    pushing.current ||= how === 'push'
    start(() => {
      const next = { ...shown, ...change }
      setShown(next)
      // As long as a new page has not come there is nothing of it to replace, only the page before, which Back needs.
      return open(next, pushing.current ? 'push' : 'replace')
    })
  }
  return { shown, choose, opening }
}
