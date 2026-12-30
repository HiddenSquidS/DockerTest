import { stored } from './stored'
import { COPY_CACHE, COPY_URL, type SavedCopy } from './types'

// The page only asks for the copy, reads it when there is no signal, and erases it. The service worker stores it.

/** Who is signed in on this device, as the server last said. A copy of anyone else is never shown. */
const PERSON_KEY = 'signed-in-person'
const MAX_AGE = 14 * 24 * 60 * 60 * 1000

export const rememberPerson = (person: string) => stored.set(PERSON_KEY, person)

/** Asks the server for a fresh copy, which also makes the login last longer. Without a signal the old one stays. */
export const saveCopy = () =>
  fetch(COPY_URL)
    .then(async (r) => {
      const text = await r.text()
      if (r.status === 401 && JSON.parse(text)?.signedOut === true) await forgetCopy()
    })
    .catch(() => {}) // read to the end, or the request stays open

export const isUsable = (copy: SavedCopy, person: string | null, now: number) => copy.person === person && now - Date.parse(copy.savedAt) < MAX_AGE

export async function readCopy(): Promise<SavedCopy | null> {
  const saved = await caches.match(COPY_URL, { cacheName: COPY_CACHE })
  const copy = (await saved?.json()) as SavedCopy | undefined
  return copy && isUsable(copy, stored.get(PERSON_KEY), Date.now()) ? copy : null
}

/** At sign-out, and whenever a page for signed-out people opens. Also the messages still shown on the phone: the next person could read them. */
export async function forgetCopy(): Promise<void> {
  stored.remove(PERSON_KEY)
  stored.remove('push-off')
  stored.remove('push-not-now')
  try {
    await window.caches?.delete(COPY_CACHE)
  } catch {} // storing is blocked, so there is no copy either
  try {
    const shown = await (await navigator.serviceWorker?.getRegistration())?.getNotifications?.()
    shown?.forEach((message) => message.close())
  } catch {} // the browser shows none
}
