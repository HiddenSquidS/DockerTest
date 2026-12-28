import { COPY_CACHE, COPY_URL, type SavedCopy } from './types'

// The page only asks for the copy, reads it when there is no signal, and erases it. The service worker stores it.

/** Who is signed in on this device, as the server last said. A copy of anyone else is never shown. */
const PERSON_KEY = 'signed-in-person'
const MAX_AGE = 14 * 24 * 60 * 60 * 1000

export const rememberPerson = (person: string) => localStorage.setItem(PERSON_KEY, person)

/** Asks the server for a fresh copy. Without a signal the old one stays. */
export const saveCopy = () => fetch(COPY_URL).then((r) => r.text()).then(() => {}, () => {}) // read to the end, or the request stays open

export const isUsable = (copy: SavedCopy, person: string | null, now: number) => copy.person === person && now - Date.parse(copy.savedAt) < MAX_AGE

export async function readCopy(): Promise<SavedCopy | null> {
  const saved = await caches.match(COPY_URL, { cacheName: COPY_CACHE })
  const copy = (await saved?.json()) as SavedCopy | undefined
  return copy && isUsable(copy, localStorage.getItem(PERSON_KEY), Date.now()) ? copy : null
}

/** At sign-out, and whenever a page for signed-out people opens. */
export async function forgetCopy(): Promise<void> {
  localStorage.removeItem(PERSON_KEY)
  if ('caches' in window) await caches.delete(COPY_CACHE)
}
