import { forgetCopy } from './saved-copy'

// Push on this device. The server keeps one row per device; the browser holds the subscription itself.

/** The person switched it off here. The browser's own permission stays "granted", so we must remember it. */
const OFF_KEY = 'push-off'

export type PushState =
  | 'install-first' // iPhone: only works after "Add to Home Screen"
  | 'unsupported'
  | 'ask' // the browser has not been asked yet
  | 'blocked'
  | 'on'
  | 'off'

const isApplePhone = () => /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches
export type Device = 'iphone' | 'android' | 'computer'
export const deviceKind = (): Device => (isApplePhone() ? 'iphone' : /Android/.test(navigator.userAgent) ? 'android' : 'computer')

export async function pushState(): Promise<PushState> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isApplePhone() && !isInstalled() ? 'install-first' : 'unsupported'
  if (Notification.permission === 'default') return 'ask'
  if (Notification.permission === 'denied') return 'blocked'
  if (localStorage.getItem(OFF_KEY)) return 'off'
  return (await subscription()) ? 'on' : 'off'
}

/** Not `serviceWorker.ready`: that waits for ever if there is none, and signing out must always finish. */
const subscription = async () => (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription()) ?? null

const send = async (method: 'POST' | 'DELETE', body: unknown) => {
  const response = await fetch('/api/push', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`push ${response.status}`)
}

const keyOf = (s: PushSubscription) => btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey ?? new ArrayBuffer()))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

async function subscribe(vapidKey: string) {
  const { pushManager } = await navigator.serviceWorker.ready
  let current = await pushManager.getSubscription()
  if (current && keyOf(current) !== vapidKey) {
    await current.unsubscribe() // made with an earlier key of ours
    current = null
  }
  await send('POST', current ?? (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey })))
}

/** Asks the browser. Call it only after a tap: a refusal is hard to undo. */
export async function turnOnPush(vapidKey: string): Promise<PushState> {
  if ((await Notification.requestPermission()) === 'granted') {
    await subscribe(vapidKey)
    localStorage.removeItem(OFF_KEY)
  }
  return pushState()
}

export async function turnOffPush() {
  localStorage.setItem(OFF_KEY, '1')
  await dropSubscription()
}

/** At each start: repairs a subscription that ended or was made with an old key, and hands the device to who is signed in. */
export async function renewPush(vapidKey: string) {
  if ('Notification' in window && Notification.permission === 'granted' && !localStorage.getItem(OFF_KEY)) await subscribe(vapidKey)
}

/** Ends it in the browser first: the push service then refuses this device, even if our server cannot be told now. */
async function dropSubscription() {
  const current = await subscription()
  if (!current) return
  await current.unsubscribe()
  await send('DELETE', { endpoint: current.endpoint }).catch(() => {})
}

/** Push first: afterwards the server no longer knows who is asking. Fails without a connection; the person is then still signed in. */
export async function signOut() {
  await dropSubscription()
  const response = await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  if (!response.ok) throw new Error(`sign-out ${response.status}`)
  await forgetCopy()
  window.location.replace('/sign-in') // a full load, so nothing of this login stays in memory
}
