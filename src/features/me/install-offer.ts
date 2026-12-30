/** Chrome on Android offers installing once, early, whatever page is open. It is kept here until the person wants it. */
type InstallOffer = Event & { prompt: () => Promise<unknown> }

let offer: InstallOffer | null = null
const listeners = new Set<() => void>()
const set = (next: InstallOffer | null) => {
  offer = next
  listeners.forEach((changed) => changed())
}
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    set(e as InstallOffer)
  })
  window.addEventListener('appinstalled', () => set(null))
}

export const listenForOffer = (changed: () => void) => {
  listeners.add(changed)
  return () => void listeners.delete(changed)
}
export const hasOffer = () => offer !== null
export const install = async () => {
  try {
    await offer?.prompt()
  } catch {
    // Already consumed or blocked; fall back to manual steps.
  } finally {
    set(null) // Chrome allows one use
  }
}
