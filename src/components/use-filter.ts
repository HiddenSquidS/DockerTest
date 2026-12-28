'use client'
import { useOptimistic, useTransition } from 'react'

/**
 * Filters that live in the address, so that Back works and a link shows the same list. A choice counts at once, also
 * while the page for it is still on its way, so a second one adds to the first. `open` changes the address.
 */
export function useFilter<F extends object>(inAddress: F, open: (next: F, how: 'push' | 'replace') => void) {
  const [opening, start] = useTransition()
  const [shown, setShown] = useOptimistic(inAddress)
  const choose = (change: Partial<F>, how: 'push' | 'replace' = 'push') =>
    start(() => {
      const next = { ...shown, ...change }
      setShown(next)
      open(next, how)
    })
  return { shown, choose, opening }
}
