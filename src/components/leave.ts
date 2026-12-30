'use client'
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'

/** Forms that hold something typed and not saved, see useLeaveQuestion() */
const unsaved = new Map<string, { saving: boolean; window: string }>()
/** Every form in which something was typed since it was last sent, also small ones and those in dialogs */
const typed = new Set<Element>()

const pruneTyped = () => {
  for (const form of typed) if (!form.isConnected) typed.delete(form)
}

/** The window (Dialog) that a form is in, "" on the page itself */
export const Window = createContext('')
/** On the whole page, or only in one window */
export const isUnsaved = (window?: string) => [...unsaved.values()].some((form) => !form.saving && (window === undefined || form.window === window))
export const somethingTyped = () => {
  pruneTyped()
  return isUnsaved() || typed.size > 0
}
/** Before the next page is opened after saving */
export const allSaved = () => unsaved.clear()

/**
 * For a form with much to fill in: the app asks before the page is left, whether by a link, Back, reloading or closing,
 * while `values` are not what they were at first and are not being saved. They can also just say whether something was
 * changed. The window it stands in asks too, see Dialog.
 */
export function useLeaveQuestion(values: unknown, saving: boolean) {
  const id = useId()
  const window = useContext(Window)
  const form = useRef({ saving, window })
  const now = JSON.stringify(values)
  const [first] = useState(now)
  const changed = now !== first
  useEffect(() => {
    form.current.saving = saving
  }, [saving])
  useEffect(() => {
    if (!changed) return
    unsaved.set(id, form.current)
    return () => void unsaved.delete(id)
  }, [changed, id])
}

let ask = (leave: () => void) => leave()
/** Shows the question. `leave` runs if the person wants to go. */
export const askToLeave = (leave: () => void) => ask(() => {
  unsaved.clear()
  pruneTyped()
  leave()
})
/** The same before a window is closed. What is typed on the page behind it stays. */
export const askToClose = (close: () => void) => ask(close)

/** For the one <LeaveQuestion>: watches what is typed and the ways out that are not links. */
export function watchLeaving(show: (leave: () => void) => void) {
  ask = show
  const stop = new AbortController()
  const { signal } = stop
  document.addEventListener('input', ({ target }) => {
    const form = target instanceof Element && !target.closest('[type=search], [role=search], [data-rows]') && target.closest('form')
    if (form) typed.add(form)
  }, { signal })
  document.addEventListener('submit', ({ target }) => void typed.delete(target as Element), { signal })
  // A call or an email leaves the page where it is, but the browser announces it as leaving.
  let calling = false
  document.addEventListener('click', ({ target }) => {
    if (!(target instanceof Element) || !target.closest('a[href^="tel:"], a[href^="mailto:"]')) return
    calling = true
    setTimeout(() => (calling = false))
  }, { signal, capture: true })
  window.addEventListener('beforeunload', (e) => {
    if (!calling && isUnsaved()) e.preventDefault()
  }, { signal })
  // Back and Forward. Browsers without this event leave without a question (Safari before 26.2). An entry of our own in
  // the history would work there too, but Next.js drops a refresh that is under way when someone goes back over it.
  window.navigation?.addEventListener('navigate', (e) => {
    const { key, url } = e.destination
    if (e.navigationType !== 'traverse' || !e.cancelable || !isUnsaved() || new URL(url).pathname === location.pathname) return
    e.preventDefault()
    askToLeave(() => window.navigation.traverseTo(key))
  }, { signal })
  return () => stop.abort()
}
