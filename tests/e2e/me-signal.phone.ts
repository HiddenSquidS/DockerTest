import { expect, type Page } from '@playwright/test'
import { test } from './faulty-proxy'
import { makeWorld, meanwhile } from './me-world'
import { serverWithoutDatabase } from './other-server'
import { signInAs } from './sign-in'

// Between "online" and "offline": the app answers with errors, not at all, or somebody else answers.

const copySaved = (page: Page) => expect.poll(() => page.evaluate(async () => (await caches.match('/api/me/events')) !== undefined), { timeout: 15_000 }).toBe(true)
/** The person comes back to the app until the page has noticed: its scripts may not listen yet, above all on a busy machine. */
const cameBack = (page: Page, noticed: () => Promise<unknown>) =>
  expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await noticed()
  }).toPass({ timeout: 40_000 })
const accept = (page: Page) => page.getByRole('button', { name: /^Accept:/ }).first()
const upcoming = (page: Page) => page.getByRole('region', { name: 'Upcoming' }).getByRole('listitem')
const offline = (page: Page) => page.getByText(/Offline\. Last updated/)
const readable = async (page: Page, event: string) => {
  await expect(offline(page)).toBeVisible({ timeout: 40_000 })
  await expect(page.getByText(event).first()).toBeVisible()
}

test('the app is down behind the proxy: the page stays, the message stays, and reopening shows the saved shifts', async ({ page, line }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  line.fail('502')
  await accept(page).click()
  await expect(page.getByText('No answer from the server, so this may or may not have been saved')).toBeVisible()
  await expect(accept(page)).toBeEnabled()
  await page.goto('/me')
  await readable(page, world.one.name)
  line.repair()
  await cameBack(page, () => expect(accept(page)).toBeEnabled({ timeout: 2000 }))

  line.fail('502')
  await cameBack(page, () => expect(offline(page)).toBeVisible({ timeout: 2000 })) // the open page asks for news and gets an error
  await readable(page, world.one.name)
})

test('the app runs but not its database: the open page and a reopened one give way to the saved shifts, and come back', async ({ page, line }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  const broken = await serverWithoutDatabase()
  try {
    line.fail(broken.port)
    await cameBack(page, () => expect(offline(page)).toBeVisible({ timeout: 2000 }))
    await readable(page, world.one.name)
    for (const path of ['/me', '/', `/me/events/${world.one.id}`]) {
      await page.goto(path)
      await readable(page, world.one.name)
    }
    await page.goto('/profile') // nothing of it is saved
    await expect(page.getByRole('heading', { name: 'This page could not be loaded' })).toBeVisible()
    await page.goto('/me')
    await readable(page, world.one.name)
    line.repair()
    await cameBack(page, () => expect(accept(page)).toBeEnabled({ timeout: 2000 }))
  } finally {
    broken.stop()
  }
})

for (const kind of ['half', 'cut', 'drip'] as const)
  test(`the signal dies in the middle of a page (${kind}): the saved shifts appear, and stay while it is bad`, async ({ page, line }) => {
    const world = makeWorld()
    await signInAs(page, world.kim)
    await copySaved(page)
    line.fail(kind, /^\/(me|profile)?([/?]|$)/)
    await page.getByRole('link', { name: new RegExp(world.one.name) }).first().click()
    await readable(page, world.one.name)
    await expect(page.getByText('Door code of Harbour')).toBeVisible()
    await page.goto('/me')
    await readable(page, world.two.name)
    let left = 0
    page.on('framenavigated', () => left++)
    await page.waitForTimeout(3000)
    expect(left).toBe(0)
    line.repair()
    await cameBack(page, () => expect(accept(page)).toBeEnabled({ timeout: 2000 }))
  })

test('a slow page that keeps coming is waited for where nothing is saved', async ({ page, line }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  line.fail('drip', /^\/profile/)
  const opened = page.goto('/profile').catch(() => {}) // it takes minutes
  await page.waitForTimeout(13_000)
  expect(page.url()).toMatch(/\/me$/) // the offline page would stand at /profile
  line.close()
  await opened
})

test('no answer from the server: waiting is visible and ends', async ({ page, line }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  line.fail('silent')
  await accept(page).click()
  await expect(page.getByRole('button', { name: /^Accept:/ }).filter({ hasText: 'Saving' })).toBeVisible()
  await expect(page.getByText('No answer from the server')).toBeVisible({ timeout: 30_000 })
  await expect(accept(page)).toBeEnabled()

  await page.getByRole('link', { name: new RegExp(world.one.name) }).first().click()
  await expect(page.getByText('Loading')).toBeVisible()
  await readable(page, world.one.name)
  await expect(page.getByText('Door code of Harbour')).toBeVisible()
})

test('yes, no, and yes again, the first two without an answer: the last word counts', async ({ page, line }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  const yes = accept(page)
  line.fail('dropped', /^\/api\/actions\//)
  await yes.click()
  await expect(page.getByText('No answer from the server')).toHaveCount(1)
  await page.getByRole('button', { name: /^Decline:/ }).first().click()
  await expect(page.getByText('No answer from the server')).toHaveCount(2)
  line.repair()
  await yes.click()
  await expect(page.getByRole('heading', { name: 'Needs your answer (2)' })).toBeVisible()
  await page.reload()
  await expect(upcoming(page).filter({ hasText: 'Set-up' })).toContainText('Accepted')
})

test('someone who goes to another page while the answer is being saved finds it saved offline too', async ({ page, context }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  await page.route('**/api/actions/me/answerShift', async (route) => {
    await new Promise((r) => setTimeout(r, 1500))
    await route.continue()
  })
  await accept(page).click()
  const copied = page.waitForResponse('**/api/me/events')
  await page.getByRole('link', { name: 'Profile' }).click()
  await expect(page.getByText('Changes saved')).toBeVisible()
  await (await copied).finished()
  await page.waitForTimeout(300) // storing happens after the answer
  await context.setOffline(true)
  await page.goto('/me')
  await readable(page, world.one.name)
  await expect(upcoming(page).filter({ hasText: 'Set-up' })).toContainText('Accepted')
})

test('an answer that was refused leaves the new times, or the cancelled event, to be read offline too', async ({ page, context }) => {
  const world = makeWorld()
  await signInAs(page, world.lea)
  await copySaved(page)
  const shift = page.getByRole('main').getByRole('listitem').filter({ hasText: world.one.name })
  const refused = async (message: string | RegExp) => {
    const copied = page.waitForResponse('**/api/me/events')
    await accept(page).click()
    await expect(page.getByText(message)).toBeVisible()
    await (await copied).finished()
    await page.waitForTimeout(300) // storing happens after the answer
    await context.setOffline(true)
    await page.goto('/me')
    await readable(page, world.one.name)
  }
  meanwhile('moveShift', world, world.one.shifts.Show!)
  await refused('The times of this shift have changed')
  await expect(shift).toContainText('19:00–23:00')

  await context.setOffline(false)
  await cameBack(page, () => expect(accept(page)).toBeEnabled({ timeout: 2000 }))
  meanwhile('cancel', world, world.one.id)
  await refused('This event was cancelled in the meantime')
  await expect(shift).toContainText('Cancelled')
  await expect(accept(page)).toHaveCount(0)
})

test('a page that is not ours never replaces the saved shifts', async ({ page, line, context }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  for (const status of [200, 401, 403]) {
    line.fail('foreign', /^\/api\/me\/events/, { status })
    expect(await page.evaluate(() => fetch('/api/me/events').then((r) => r.text()))).toContain('Hotel')
    await page.waitForTimeout(300) // storing happens after the answer
  }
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

test('where storing fails, pages still open', async ({ page, context }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  await context.serviceWorkers()[0]!.evaluate(() => void (caches.has = () => Promise.reject(new Error('blocked'))))
  await page.goto('/me')
  await expect(accept(page)).toBeEnabled()
})

test('the health addresses say what is wrong, also in a browser that has the app', async ({ page, line }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  const broken = await serverWithoutDatabase()
  line.fail(broken.port)
  try {
    for (const path of ['/health', '/health/messages']) {
      await page.goto(path)
      await expect(page.getByText('database not reachable')).toBeVisible()
    }
  } finally {
    broken.stop()
  }
})
