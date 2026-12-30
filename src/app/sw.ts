/// <reference lib="webworker" />
import { NetworkFirst, Serwist, Strategy, type PrecacheEntry, type StrategyHandler } from 'serwist'
import { COPY_CACHE, COPY_URL, PATIENCE_MS, TAKE_OVER } from '@/features/me/types'
import common from '#messages/en/common.json'
import me from '#messages/en/me.json'

declare const self: ServiceWorkerGlobalScope & { __SW_MANIFEST: (PrecacheEntry | string)[] | undefined }

/**
 * A page, or its data when a link is tapped: all of it from the network, or nothing, which leads to the offline page.
 * A half page would stay empty or say "Loading" for ever, because nothing can take its place once it is handed on.
 */
class WholePage extends Strategy {
  async _handle(request: Request, handler: StrategyHandler) {
    const { pathname } = new URL(request.url)
    // The crew's pages; / leads them to /me.
    const saved = /^\/(me(\/.*)?)?$/.test(pathname) && (await caches.has(COPY_CACHE).catch(() => false)) // storing can be blocked
    let page: Response | undefined
    let reader: ReadableStreamDefaultReader | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let gaveUp = false
    const patience = (giveUp: (reason: Error) => void) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        gaveUp = true
        giveUp(new Error('no answer in time'))
      }, PATIENCE_MS)
    }
    const read = async (giveUp: (reason: Error) => void) => {
      patience(giveUp)
      page = await handler.fetch(request)
      if (gaveUp) {
        void page.body?.cancel().catch(() => {})
        return page
      }
      // The proxy answers, but not the app behind it. With 500 the app itself has failed: its own page says so where nothing is saved.
      if (page.status > 500 || (page.status === 500 && saved)) throw new Error(`no app: ${page.status}`)
      reader = page.clone().body?.getReader() // none in a redirect, which the browser follows itself
      while (reader && !(await reader.read()).done) {
        if (gaveUp) break
        if (!saved || pathname === '/') patience(giveUp) // without a copy to show instead, slow is better than nothing; / is a manager's page
      }
      return page
    }
    try {
      return await new Promise<Response>((done, giveUp) => void read(giveUp).then(done, giveUp))
    } catch (error) {
      void reader?.cancel().catch(() => {})
      void page?.body?.cancel().catch(() => {})
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}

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
              // Read in full, because a hotel network can answer everything with its own page, with any status.
              const answer = await response.clone().json().catch(() => null)
              if (answer?.signedOut) {
                await caches.delete(COPY_CACHE) // or access removed
                await self.registration.getNotifications().then((shown) => shown.forEach((m) => m.close())).catch(() => {})
              }
              return answer?.events ? response : null
            },
          },
        ],
      }),
    },
    // Not /health and /health/messages: their 503 says what is wrong, and the operator reads it in a browser.
    // Not the way to Google and back: the browser follows it by itself, however long it takes, with its cookies and to another site.
    { matcher: ({ request, url }) => request.mode === 'navigate' && !/^\/(health|api\/google\/)/.test(url.pathname), handler: new WholePage() },
    // The data of a page. If it does not come, Next.js loads the whole page, which ends above.
    { matcher: ({ request, sameOrigin }) => sameOrigin && request.headers.has('rsc'), handler: new WholePage() },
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
