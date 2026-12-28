'use client'
import { useEffect, useRef } from 'react'

/** Scrolls to a message each time it appears: a refusal may be below the visible part of a list or dialog. */
export function useIntoView(shown: unknown) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (shown) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [shown])
  return ref
}
