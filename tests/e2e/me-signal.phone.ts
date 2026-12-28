import { expect, test as base, type Page } from '@playwright/test'
import { faultyProxy } from './faulty-proxy'
import { makeWorld } from './me-world'
import { signInAs } from './sign-in'

// Between "online" and "offline": the app answers with errors, not at all, or somebody else answers.
const test = base.extend<{ line: Awaited<ReturnType<typeof faultyProxy>> }>({
  line: async ({}, run) => {
    const line = await faultyProxy()
    await run(line)
    line.close()
  },
  baseURL: async ({ line }, run) => run(line.url),
})

const copySaved = (page: Page) => expect.poll(() => page.evaluate(async () => (await caches.match('/api/me/events')) !== undefined), { timeout: 15_000 }).toBe(true)
const cameBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')))
const accept = (page: Page) => page.getByRole('button', { name: /^Accept:/ }).first()
const readable = async (page: Page, event: string) => {
  await expect(page.getByText(/Offline\. Last updated/)).toBeVisible({ timeout: 40_000 })
  await expect(page.getByText(event).first()).toBeVisible()
}

test('the app is down behind the proxy: the page stays, the message stays, and reopening shows the saved shifts', async ({ page, line }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  line.fail('502')
  await accept(page).click()
  await expect(page.getByText('Your answer was not saved. Check your connection')).toBeVisible()
  await expect(accept(page)).toBeEnabled()
  await page.goto('/me')
  await readable(page, world.one.name)
  line.repair()
  await cameBack(page)
  await expect(accept(page)).toBeEnabled()

  line.fail('502')
  await cameBack(page) // the open page asks for news and gets an error
  await readable(page, world.one.name)
})

test('no answer from the server: waiting is visible and ends', async ({ page, line }) => {
  test.setTimeout(90_000)
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  line.fail('silent')
  await accept(page).click()
  await expect(page.getByRole('button', { name: /^Accept:/ }).filter({ hasText: 'Saving' })).toBeVisible()
  await expect(page.getByText('No answer from the server')).toBeVisible({ timeout: 20_000 })
  await expect(accept(page)).toBeEnabled()

  await page.getByRole('link', { name: new RegExp(world.one.name) }).first().click()
  await expect(page.getByText('Loading')).toBeVisible()
  await readable(page, world.one.name)
  await expect(page.getByText('Door code of Harbour')).toBeVisible()
})

test('a page that is not ours never replaces the saved shifts', async ({ page, line, context }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  line.fail('foreign', /^\/api\/me\/events/)
  expect(await page.evaluate(() => fetch('/api/me/events').then((r) => r.text()))).toContain('Hotel')
  await page.waitForTimeout(300) // storing happens after the answer
  await context.setOffline(true)
  await page.goto('/me')
  await readable(page, world.one.name)
})

test('a sign-out that fails leaves notifications on', async ({ page, line }) => {
  // Real subscriptions need a push service, so the browser's side is played here.
  await page.addInitScript(() => {
    const device = { endpoint: 'https://web.push.apple.com/sign-out-test', unsubscribe: async () => (((window as { ended?: boolean }).ended = true)), toJSON: () => ({ endpoint: device.endpoint, keys: { p256dh: 'k', auth: 'a' } }) }
    PushManager.prototype.getSubscription = async () => device as unknown as PushSubscription
  })
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  await page.goto('/profile')
  const calls: string[] = []
  page.on('request', (r) => r.url().endsWith('/api/push') && calls.push(r.method()))
  line.fail('502', /sign-out/)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByText('You are still signed in')).toBeVisible()
  expect(calls).toEqual(['DELETE', 'POST'])
  expect(await page.evaluate(() => (window as { ended?: boolean }).ended)).toBeUndefined()
  line.repair()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/sign-in/)
})

test('without its service worker, notifications say that they could not be turned on', async ({ page, line, context }) => {
  await context.grantPermissions(['notifications'])
  const world = makeWorld()
  line.fail('502', /^\/serwist/)
  await signInAs(page, world.kim)
  await page.goto('/profile')
  await page.getByRole('button', { name: 'Turn on notifications' }).click()
  await expect(page.getByText('Notifications could not be turned on')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Turn on notifications' })).toBeEnabled()
})
