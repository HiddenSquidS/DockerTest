import { expect, test, type Page } from '@playwright/test'
import { makeWorld, meanwhile } from './me-world'
import { signInAs } from './sign-in'

const copyExists = (page: Page) => page.evaluate(async () => (await caches.match('/api/me/events')) !== undefined)
/** The service worker stores the copy a moment after the page has loaded. */
const copySaved = (page: Page) => expect.poll(() => copyExists(page), { timeout: 15_000 }).toBe(true)
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
const openShifts = (page: Page) => page.getByRole('region', { name: 'Needs your answer' }).getByRole('listitem')

test('answering: accept one shift, decline another, change an answer', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await expect(page).toHaveURL(/\/me$/)
  await expect(openShifts(page)).toHaveCount(3)
  await expect(page.getByText(world.plan.name)).toHaveCount(0)
  await fits(page)

  await openShifts(page).filter({ hasText: 'Set-up' }).getByRole('button', { name: 'Accept' }).click()
  await expect(page.getByText('Shift accepted')).toBeVisible()
  await expect(openShifts(page)).toHaveCount(2)
  await openShifts(page).filter({ hasText: world.two.name }).getByRole('button', { name: 'Decline' }).click()
  await expect(openShifts(page)).toHaveCount(1)
  const upcoming = page.getByRole('region', { name: 'Upcoming' })
  await expect(upcoming.getByRole('listitem').filter({ hasText: 'Set-up' })).toContainText('Accepted')
  await expect(upcoming.getByRole('listitem').filter({ hasText: world.two.name })).toContainText('Declined')

  await upcoming.getByRole('link', { name: new RegExp(world.two.name) }).click()
  await expect(page.getByRole('heading', { level: 1, name: world.two.name })).toBeVisible()
  await page.getByRole('button', { name: 'Accept instead' }).click()
  await expect(page.getByRole('button', { name: 'Decline instead' })).toBeVisible()
  await fits(page)
})

test('the event page: place with a map link, crew names, gear, a phone number to call; closed for others', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.lea)
  await page.goto(`/me/events/${world.one.id}`)
  await expect(page.getByRole('link', { name: 'Open in maps' })).toHaveAttribute('href', /google\.com\/maps.*Harbour/)
  await expect(page.getByText('Door code of Harbour')).toBeVisible()
  await expect(page.getByText('Kim Crew').first()).toBeVisible()
  await expect(page.getByText('MIX-7')).toBeVisible()
  await expect(page.getByRole('link', { name: /Call Crew/ })).toHaveAttribute('href', 'tel:+38923111222')
  expect(await page.content()).not.toContain('70200002') // nobody's own number

  for (const id of [world.two.id, world.plan.id, 'nonsense']) {
    await page.goto(`/me/events/${id}`)
    await expect(page).toHaveURL(/\/me\?gone=1$/)
    await expect(page.getByText('You are not on the crew of that event')).toBeVisible()
  }
})

test('a shift that moved or was cancelled while the page was open is not answered', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.lea)
  meanwhile('moveShift', world, world.one.shifts.Show!)
  await page.getByRole('button', { name: 'Accept' }).click()
  await expect(page.getByText('The times of this shift have changed')).toBeVisible()
  await expect(page.getByText('19:00–23:00', { exact: true })).toBeVisible()
  await expect(page.getByText('Time changed')).toBeVisible()
  await expect(page.getByText(/Before: .*20:00–23:00/)).toBeVisible()

  meanwhile('cancel', world, world.one.id)
  await page.getByRole('button', { name: 'Accept' }).click()
  await expect(page.getByText('This event was cancelled in the meantime')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Upcoming' }).getByText('Cancelled')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0)
})

test('without a signal: every shift and event can be read, nothing can be answered, and it refreshes by itself', async ({ page, context }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)

  await context.setOffline(true)
  await expect(page.getByText(/Offline\. Last updated \d\d:\d\d$/)).toBeVisible() // the open page notices
  await expect(openShifts(page).getByRole('button').first()).toBeDisabled()

  await page.goto('/') // reopened, at another address
  await expect(page.getByText(/Offline\. Last updated \d\d:\d\d$/)).toBeVisible()
  await expect(openShifts(page)).toHaveCount(3)
  for (const button of await page.getByRole('button', { name: /^(Accept|Decline)/ }).all()) await expect(button).toBeDisabled()
  await expect(page.getByText('Connect to answer').first()).toBeVisible()
  await expect(page.getByText(world.plan.name)).toHaveCount(0)

  await page.getByRole('link', { name: new RegExp(world.one.name) }).first().click() // never opened before
  await expect(page.getByRole('heading', { level: 1, name: world.one.name })).toBeVisible()
  await expect(page.getByText('Lea Crew')).toBeVisible()
  await expect(page.getByText('MIX-7')).toBeVisible()
  await page.goto(`/me/events/${world.two.id}`) // as from a push message
  await expect(page.getByText('Door code of Castle')).toBeVisible()
  await expect(page.getByText('Long cable')).toBeVisible()
  await fits(page)
  await page.goto('/profile')
  await expect(page.getByText('This page needs a connection')).toBeVisible()
  await page.goto(`/me/events/${world.plan.id}`)
  await expect(page.getByText('Nowhere')).toHaveCount(0)

  await page.goto('/me')
  await expect(page.getByText(/Offline\. Last updated/)).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByRole('button', { name: 'Accept' }).first()).toBeEnabled()
  await expect(page.getByText('Offline.')).toHaveCount(0)

  await context.setOffline(true)
  await page.goto('/me')
  await context.setOffline(false) // before the page could listen for it
  await expect(page.getByRole('button', { name: 'Accept' }).first()).toBeEnabled()
})

test('typed text survives losing and regaining the signal', async ({ page, context }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  await page.getByRole('link', { name: 'Profile' }).click()
  await page.getByLabel('Name').fill('Half a na')
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('No connection')).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByLabel('Name')).toHaveValue('Half a na')
})

test('signing out erases the saved copy; so does access that was removed; the next person never sees it', async ({ page, context }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  await page.goto('/profile')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/sign-in/)
  expect(await copyExists(page)).toBe(false)
  await context.setOffline(true)
  await page.goto('/me')
  await expect(page.getByText('There are no saved shifts on this device')).toBeVisible()
  await context.setOffline(false)
  await expect(page).toHaveURL(/sign-in/)

  await signInAs(page, world.kim)
  await copySaved(page)
  meanwhile('endSessions', world, world.kim)
  expect(await page.evaluate(() => fetch('/api/me/events').then((r) => r.status))).toBe(401) // the next contact with the server
  await expect.poll(() => copyExists(page)).toBe(false)

  // Even a copy that was somehow left behind is not shown to someone else.
  await page.goto('/sign-in')
  await signInAs(page, world.lea)
  await copySaved(page)
  await page.evaluate(async () => {
    const cache = await caches.open('my-events')
    const copy = await (await cache.match('/api/me/events'))!.json()
    await cache.put('/api/me/events', Response.json({ ...copy, person: 'someone else' }))
  })
  await context.setOffline(true)
  await page.goto('/me')
  await expect(page.getByText('There are no saved shifts on this device')).toBeVisible()
})

test('installable: manifest, icons and service worker; company pages are not stored on the device', async ({ page, request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json()
  expect(manifest).toMatchObject({ name: 'Backline', start_url: '/me', display: 'standalone' })
  expect(manifest.icons.map((i: { purpose: string }) => i.purpose)).toEqual(expect.arrayContaining(['any', 'maskable']))
  for (const icon of manifest.icons) expect((await request.get(icon.src)).headers()['content-type']).toBe('image/png')

  await signInAs(page, 'ana')
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1)
  await copySaved(page)
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL)).toMatch(/\/serwist\/sw\.js$/)
  await page.goto('/profile')
  const stored = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)))).flat())
  expect(stored.filter((path) => !path.startsWith('/_next/static/')).sort()).toEqual(['/api/me/events', '/~offline'])
})

test('a push message is shown, also one the app cannot read', async ({ page, context }) => {
  await context.grantPermissions(['notifications'])
  await signInAs(page, 'ana')
  await copySaved(page)
  const browser = await context.newCDPSession(page)
  const registered = new Promise<string>((found) => browser.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => registrations[0] && found(registrations[0].registrationId)))
  await browser.send('ServiceWorker.enable')
  const push = async (data: string) => browser.send('ServiceWorker.deliverPushMessage', { origin: new URL(page.url()).origin, registrationId: await registered, data })
  const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, n.data.url]))
  await push(JSON.stringify({ web_push: 8030, notification: { title: 'Shift time changed', body: 'Now 18:00', tag: 'a', navigate: 'http://localhost/me' } }))
  await push(JSON.stringify({ web_push: 8030, notification: { title: 'Event cancelled', body: 'Summer Stage', tag: 'a', navigate: 'http://localhost/me' } })) // the same tag replaces it
  await push('not json')
  await expect.poll(async () => (await shown()).sort()).toEqual([
    ['Backline', 'There is news about your shifts. Open the app to read it.', undefined],
    ['Event cancelled', 'Summer Stage', 'http://localhost/me'],
  ])
})

test('only devices of real push services are saved, and only for people who are signed in', async ({ page, request }) => {
  expect((await request.get('/api/me/events')).status()).toBe(401)
  expect((await request.post('/api/push', { data: {} })).status()).toBe(401)
  await signInAs(page, 'ana')
  const post = (endpoint: string) => page.evaluate((e) => fetch('/api/push', { method: 'POST', body: JSON.stringify({ endpoint: e, keys: { p256dh: 'k', auth: 'a' } }) }).then((r) => r.status), endpoint)
  expect(await post('https://db:5432/')).toBe(400)
  expect(await post('https://web.push.apple.com/me-phone-test')).toBe(204)
})

test('a tapped push message opens its page, and asks first when a form is half filled', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  const tapped = (path: string) =>
    page.evaluate((url) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { open: url } })), new URL(path, page.url()).href)
  await tapped(`/me/events/${world.two.id}`)
  await expect(page.getByRole('heading', { level: 1, name: world.two.name })).toBeVisible()

  await page.getByRole('link', { name: 'Profile' }).click()
  await page.getByLabel('Name').fill('Half a na')
  await tapped(`/me/events/${world.one.id}`)
  await expect(page.getByRole('dialog')).toContainText('What you typed here is not saved yet')
  await page.getByRole('button', { name: 'Go back' }).click()
  await expect(page.getByLabel('Name')).toHaveValue('Half a na')
  await tapped(`/me/events/${world.one.id}`)
  await page.getByRole('button', { name: 'Leave without saving' }).click()
  await expect(page.getByRole('heading', { level: 1, name: world.one.name })).toBeVisible()
})
