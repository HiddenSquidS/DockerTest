import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { signInAs } from './sign-in'

// The login cookie also comes along from other addresses of the same domain, such as the firm's website.

test('a page of another address cannot use the login of a person', async ({ page }) => {
  await signInAs(page, 'ana')
  const own = new URL(page.url()).origin
  const request = page.request // with her cookies
  const foreign = 'http://www.localhost:8080'
  const device = { endpoint: 'https://web.push.apple.com/foreign-page', keys: { p256dh: 'k', auth: 'a' } }
  for (const origin of [foreign, 'null', own.replace('localhost', 'www.localhost')]) {
    const headers = { origin }
    expect((await request.post('/api/me/answer', { headers, data: {} })).status()).toBe(403)
    expect((await request.post('/api/push', { headers, data: device })).status()).toBe(403)
    expect((await request.delete('/api/push', { headers, data: device })).status()).toBe(403)
    expect((await request.get('/api/me/events', { headers })).status()).toBe(403)
    expect((await request.post('/api/auth/sign-out', { headers, data: {} })).status()).toBe(403) // checked by the login library
  }
  expect((await request.post('/api/push', { data: device })).status()).toBe(403) // no origin at all
  for (const site of ['same-site', 'cross-site']) expect((await request.get('/api/me/events', { headers: { 'sec-fetch-site': site } })).status()).toBe(403)

  const headers = { origin: own }
  expect((await request.post('/api/push', { headers, data: device })).status()).toBe(204)
  expect((await request.delete('/api/push', { headers, data: device })).status()).toBe(204)
  expect((await request.get('/api/me/events', { headers: { 'sec-fetch-site': 'none' } })).status()).toBe(200)
})

test('a real page of another address: nothing gets through', async ({ page, context }) => {
  await signInAs(page, 'ana')
  const own = new URL(page.url()).origin
  const answered: number[] = []
  context.on('response', (r) => r.url().includes('/api/') && !r.request().serviceWorker() && r.frame().page() === other && answered.push(r.status()))
  const other = await context.newPage()
  const firm = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>The firm</h1>')).listen(0) // the same site, another port
  await new Promise((ready) => firm.once('listening', ready))
  await other.goto(`http://localhost:${(firm.address() as AddressInfo).port}/`)
  await other.evaluate(async (app) => {
    const send = (path: string, init: RequestInit) => fetch(app + path, { mode: 'no-cors', credentials: 'include', ...init }).catch(() => {})
    await send('/api/push', { method: 'POST', body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: 'k', auth: 'a' } }) })
    await send('/api/me/answer', { method: 'POST', body: '{}' })
    await send('/api/me/events', {})
  }, own)
  await expect.poll(() => answered).toEqual([403, 403, 403])
  await other.close()
  firm.close()
})

test('Server Actions check the origin themselves, also behind the proxy, which names the address in X-Forwarded-Host', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/settings')
  const sent = page.waitForRequest((r) => r.method() === 'POST' && 'next-action' in r.headers())
  await page.getByRole('button', { name: 'Save changes' }).click()
  const action = await sent
  await expect(page.getByText('Changes saved')).toBeVisible()
  const own = new URL(page.url())
  const again = async (origin: string, behind: Record<string, string>) => {
    const { 'next-action': id, 'content-type': type, accept, 'next-router-state-tree': tree } = await action.allHeaders()
    const response = await page.request.post('/settings', { headers: { 'next-action': id!, 'content-type': type!, accept: accept!, 'next-router-state-tree': tree!, origin, ...behind }, data: action.postDataBuffer()! })
    return response.status()
  }
  const caddy = { 'x-forwarded-host': 'plan.firm.example', 'x-forwarded-proto': 'https' }
  expect(await again('https://plan.firm.example', caddy)).toBe(200)
  expect(await again('https://www.firm.example', caddy)).toBe(500)
  expect(await again(own.origin, {})).toBe(200)
  expect(await again('http://localhost:9', {})).toBe(500)
})
