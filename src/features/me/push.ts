import { allSaved } from '@/components/leave'
import { giveUp } from '@/lib/send-action'
import { forgetCopy } from './saved-copy'
import { stored } from './stored'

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
  if (stored.get(OFF_KEY)) return 'off'
  return (await subscription()) ? 'on' : 'off'
}

/** Not `serviceWorker.ready`: that waits for ever if there is none, and signing out must always finish. */
const subscription = async () => (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription()) ?? null

const send = async (method: 'POST' | 'DELETE', body: unknown) => {
  const response = await fetch('/api/push', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: giveUp() })
  if (!response.ok) throw new Error(`push ${response.status}`)
}

const keyOf = (s: PushSubscription) => btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey ?? new ArrayBuffer()))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

function decodeKey(vapidKey: string): Uint8Array<ArrayBuffer> {
  const padded = vapidKey.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(vapidKey.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** `ready` waits for ever if the service worker could not be installed, for example on a bad signal. */
const ready = () =>
  Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, fail) => setTimeout(() => fail(new Error('no service worker')), 10_000))])

async function subscribe(vapidKey: string) {
  const { pushManager } = await ready()
  let current = await pushManager.getSubscription()
  if (current && keyOf(current) !== vapidKey) {
    await current.unsubscribe() // made with an earlier key of ours
    current = null
  }
  await send('POST', current ?? (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(vapidKey) })))
}

/** Asks the browser. Call it only after a tap: a refusal is hard to undo. */
export async function turnOnPush(vapidKey: string): Promise<PushState> {
  if ((await Notification.requestPermission()) === 'granted') {
    await subscribe(vapidKey)
    stored.remove(OFF_KEY)
  }
  return pushState()
}

export async function turnOffPush() {
  await dropSubscription()
  stored.set(OFF_KEY, '1')
}

/** At each start: repairs a subscription that ended or was made with an old key, and hands the device to who is signed in. */
export async function renewPush(vapidKey: string) {
  if ('Notification' in window && Notification.permission === 'granted' && !stored.get(OFF_KEY)) await subscribe(vapidKey)
}

/** Ends it in the browser first: the push service then refuses this device, even if our server cannot be told now. */
async function dropSubscription() {
  const current = await subscription()
  if (!current) return
  await current.unsubscribe()
  await send('DELETE', { endpoint: current.endpoint }).catch(() => {})
}

/**
 * The server forgets the device first: afterwards it no longer knows who is asking. The browser ends the subscription
 * last, so that push goes on if signing out fails, for example without a connection.
 */
export async function signOut() {
  const device = await subscription()
  const forgotten = device !== null && (await send('DELETE', { endpoint: device.endpoint }).then(() => true, () => false))
  try {
    const response = await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: giveUp() })
    if (!response.ok) throw new Error(`sign-out ${response.status}`)
  } catch (error) {
    if (forgotten) await send('POST', device).catch(() => {}) // otherwise repaired at the next start
    throw error
  }
  await device?.unsubscribe().catch(() => {})
  await forgetCopy()
  allSaved() // the login has ended: nothing may keep the page open now
  window.location.replace('/sign-in') // a full load, so nothing of this login stays in memory
}
