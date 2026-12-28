'use client'
import { useEffect } from 'react'

/** Where focus may go if `element` disappears: its section of the page, then the page. Nothing for parts of a dialog. */
export const placesAround = (element: Element) => [element.closest('section'), element.closest('main')].filter((place) => place !== null)

/** Focuses the heading of the nearest place that is still there, without scrolling. */
export function focusNearest(places: Element[]) {
  const place = places.find((p) => p.isConnected)
  const target = place?.querySelector<HTMLElement>('h1, h2, h3') ?? (place as HTMLElement | undefined)
  if (!target) return
  if (!target.hasAttribute('tabindex')) target.tabIndex = -1
  target.focus({ preventScroll: true })
}

/**
 * A button often disappears with what it changed: "Confirm event" once the event is confirmed. The browser then drops
 * the focus, and people without a mouse would start again at the top of the page.
 */
export function KeepFocus() {
  useEffect(() => {
    let last: { element: Element; places: Element[] } | null = null
    const onFocus = () => {
      const element = document.activeElement
      last = element && element !== document.body ? { element, places: placesAround(element) } : null
    }
    // Leaving a field by clicking beside it is not a loss.
    const onBlur = () => queueMicrotask(() => {
      if (last?.element.isConnected && document.activeElement === document.body) last = null
    })
    const observer = new MutationObserver(() => {
      if (last && !last.element.isConnected && document.activeElement === document.body) focusNearest(last.places)
    })
    onFocus()
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onBlur)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onBlur)
      observer.disconnect()
    }
  }, [])
  return null
}
