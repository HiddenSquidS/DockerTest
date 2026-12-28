'use client'
import { useEffect } from 'react'
import './install-offer' // listens from the first page on
import { renewPush } from './push'
import { rememberPerson, saveCopy } from './saved-copy'
import { TAKE_OVER } from './types'
import { onReturn } from './use-online'

/** On every signed-in page: keeps the offline copy fresh and this device's push subscription alive. */
export function DeviceSync({ person, vapidKey }: { person: string; vapidKey: string }) {
  useEffect(() => {
    rememberPerson(person)
    const worker = navigator.serviceWorker
    if (!worker) return
    // Only the service worker stores the copy, so on the first visit it must take over first. It does that when it
    // starts, but misses a page that was loading at that moment: such a page asks for it.
    worker.addEventListener('controllerchange', saveCopy)
    if (worker.controller) void saveCopy()
    else void worker.ready.then(({ active }) => worker.controller || active?.postMessage(TAKE_OVER))
    const stop = onReturn(saveCopy)
    renewPush(vapidKey).catch(() => {}) // tried again at the next start
    return () => {
      worker.removeEventListener('controllerchange', saveCopy)
      stop()
    }
  }, [person, vapidKey])
  return null
}
