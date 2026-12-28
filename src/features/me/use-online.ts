'use client'
import { useSyncExternalStore } from 'react'

const listen = (changed: () => void) => {
  window.addEventListener('online', changed)
  window.addEventListener('offline', changed)
  return () => {
    window.removeEventListener('online', changed)
    window.removeEventListener('offline', changed)
  }
}
export const useOnline = () => useSyncExternalStore(listen, () => navigator.onLine, () => true)

/** Runs `back` when the signal returns and when the person comes back to the app. */
export function onReturn(back: () => void) {
  const visible = () => {
    if (document.visibilityState === 'visible' && navigator.onLine) back()
  }
  window.addEventListener('online', back)
  document.addEventListener('visibilitychange', visible)
  return () => {
    window.removeEventListener('online', back)
    document.removeEventListener('visibilitychange', visible)
  }
}
