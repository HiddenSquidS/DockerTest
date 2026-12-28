/// <reference lib="webworker" />
import { NetworkFirst, NetworkOnly, Serwist, type PrecacheEntry } from 'serwist'
import { COPY_CACHE, COPY_URL, TAKE_OVER } from '@/features/me/types'
import common from '#messages/en/common.json'
import me from '#messages/en/me.json'

declare const self: ServiceWorkerGlobalScope & { __SW_MANIFEST: (PrecacheEntry | string)[] | undefined }

// Backstage there is often a weak signal rather than none: after this long the saved copy is more useful than waiting.
const PATIENCE_SECONDS = 10

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true, // no open page is reloaded: it keeps its own version until it is opened again
  clientsClaim: true,
  // Nothing else is stored: pages with company data never stay on the phone.
  runtimeCaching: [
    {
      matcher: ({ url, sameOrigin }) => sameOrigin && url.pathname === COPY_URL,
      handler: new NetworkFirst({
        cacheName: COPY_CACHE,
        plugins: [
          {
            cacheWillUpdate: async ({ response }) => {
              if (response.status === 401 || response.status === 403) await caches.delete(COPY_CACHE) // signed out, or access removed
              // A hotel network can answer everything with its own page.
              const ours = response.status === 200 && !response.redirected && response.headers.get('content-type')?.includes('json')
              return ours ? response : null
            },
          },
        ],
      }),
    },
    {
      matcher: ({ request }) => request.mode === 'navigate',
      handler: new NetworkOnly({
        networkTimeoutSeconds: PATIENCE_SECONDS,
        plugins: [
          {
            // The proxy answers, but the app behind it does not: the same as no connection.
            fetchDidSucceed: async ({ response }) => {
              if (response.status >= 502 && response.status <= 504) throw new Error(`no app: ${response.status}`)
              return response
            },
          },
        ],
      }),
    },
    // The data of a page, when a link is tapped. If it does not come, Next.js loads the whole page, which ends above.
    { matcher: ({ request, sameOrigin }) => sameOrigin && request.headers.has('rsc'), handler: new NetworkOnly({ networkTimeoutSeconds: PATIENCE_SECONDS }) },
  ],
  fallbacks: { entries: [{ url: '/~offline', matcher: ({ request }) => request.destination === 'document' }] },
})
serwist.addEventListeners()

self.addEventListener('message', (event) => {
  if (event.data === TAKE_OVER) event.waitUntil(self.clients.claim())
})

type PushMessage = { title?: string; body?: string; tag?: string; navigate?: string }

// Always shows something, also for a message it cannot read: iPhone ends the subscription otherwise.
self.addEventListener('push', (event) => {
  let message: PushMessage = {}
  try {
    message = event.data?.json().notification ?? {}
  } catch {}
  event.waitUntil(
    self.registration.showNotification(message.title ?? common.app, {
      body: message.body ?? me.push.unreadable,
      tag: message.tag,
      data: { url: message.navigate },
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const wanted = new URL(event.notification.data?.url ?? '/me', self.location.origin)
  const url = wanted.origin === self.location.origin ? wanted.href : `${self.location.origin}/me`
  event.waitUntil(open(url))
})

async function open(url: string) {
  const [page] = await self.clients.matchAll({ type: 'window' })
  if (!page) return self.clients.openWindow(url)
  await page.focus().catch(() => {})
  page.postMessage({ open: url }) // the page goes there itself, so that a half-filled form can ask first
}
