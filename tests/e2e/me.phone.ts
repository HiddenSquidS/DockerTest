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
  await expect(page.getByText(/^Set-up, .*: accepted$/)).toBeVisible()
  await openShifts(page).filter({ hasText: world.two.name }).getByRole('button', { name: 'Decline' }).click()
  await expect(openShifts(page).filter({ hasText: world.two.name }).getByRole('button', { name: 'Accept instead' })).toBeVisible()
  await expect(openShifts(page).filter({ hasText: 'Set-up' })).toContainText('Accepted')
  await expect(page.getByRole('heading', { name: 'Needs your answer (1)' })).toBeVisible()
  await expect(openShifts(page)).toHaveCount(3) // they stay in place until the page is opened again
  await page.reload()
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

test('on a phone with another clock every shift names its time zone, also once it is accepted', async ({ browser }) => {
  const world = makeWorld()
  const page = await (await browser.newContext({ timezoneId: 'Europe/London' })).newPage()
  await signInAs(page, world.lea)
  await page.getByRole('button', { name: /^Accept:/ }).click()
  await expect(page.getByText(/^Show, .*: accepted$/)).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region', { name: 'Upcoming' }).getByRole('listitem')).toContainText('All times are local times in Europe/Skopje.')
})

test('tapping twice on one spot answers one shift only', async ({ page }) => {
  const world = makeWorld()
  await page.route('**/api/actions/me/answerShift', async (route) => {
    await new Promise((r) => setTimeout(r, 300))
    await route.continue()
  })
  await signInAs(page, world.kim)
  for (const path of ['/me', `/me/events/${world.two.id}`]) {
    await page.goto(path)
    const button = page.getByRole('button', { name: /^Accept:/ }).first()
    await button.scrollIntoViewIfNeeded()
    const { x, y, width, height } = (await button.boundingBox())!
    for (let i = 0; i < 4; i++) {
      await page.touchscreen.tap(x + width / 2, y + height / 2)
      await page.waitForTimeout(500)
    }
  }
  await page.goto('/me')
  await expect(openShifts(page)).toHaveCount(1) // of three: one accepted here, one on its event page
  await expect(page.getByRole('region', { name: 'Upcoming' }).getByText('Accepted')).toHaveCount(2)
})

test('with a keyboard, focus stays with the shift that was answered, and Enter once more changes nothing', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.lea)
  const sent: string[] = []
  page.on('request', (r) => r.url().endsWith('/api/actions/me/answerShift') && sent.push(r.postDataJSON().answer))
  await page.getByRole('button', { name: /^Accept:/ }).press('Enter')
  await expect(page.getByRole('group', { name: /^Accepted: Show/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: /^Decline instead:/ })).toBeFocused()

  await page.goto(`/me/events/${world.one.id}`)
  await page.getByRole('button', { name: /^Decline instead:/ }).focus()
  for (let i = 0; i < 12; i++) { // held down: the browser repeats the key
    await page.keyboard.down('Enter')
    await page.waitForTimeout(100)
  }
  await page.keyboard.up('Enter')
  await expect(page.getByRole('group', { name: /^Declined: Show/ })).toBeFocused()
  expect(sent).toEqual(['accepted', 'declined'])

  // Held down while the server refuses: one try, not one after the other
  await page.route('**/api/actions/me/answerShift', (route) => { sent.push('failed'); return route.abort() })
  await page.getByRole('button', { name: /^Accept instead:/ }).focus()
  for (let i = 0; i < 8; i++) {
    await page.keyboard.down('Enter')
    await page.waitForTimeout(100)
  }
  await page.keyboard.up('Enter')
  await expect(page.getByText('No answer from the server')).toHaveCount(1)
  expect(sent.filter((s) => s === 'failed')).toHaveLength(1)
})

test('signed out in the meantime: the answer says so, and signing in leads back', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.lea)
  await page.goto(`/me/events/${world.one.id}`)
  meanwhile('endSessions', world, world.lea)
  await page.getByRole('button', { name: /^Accept:/ }).click()
  await expect(page.getByText('You are signed out. Sign in again')).toBeVisible()
  await expect(page).toHaveURL(/sign-in\?next=/)
})

test('daily use keeps a person signed in', async ({ page, context }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await copySaved(page)
  meanwhile('ageSession', world, world.kim)
  const daysLeft = async () => ((await context.cookies()).find((c) => c.name.includes('session_token'))!.expires - Date.now() / 1000) / 86_400
  const cookie = (await context.cookies()).find((c) => c.name.includes('session_token'))!
  await context.addCookies([{ ...cookie, expires: Date.now() / 1000 + 10 * 86_400 }])
  expect(await daysLeft()).toBeLessThan(11)
  await page.goto('/profile')
  await expect.poll(daysLeft).toBeGreaterThan(29)
})

test('a phone that refuses to store anything can still be used, and signed out', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('blocked', 'SecurityError') } }))
  const world = makeWorld()
  await signInAs(page, world.kim)
  await expect(openShifts(page)).toHaveCount(3)
  await page.getByRole('button', { name: 'Not now' }).click()
  await page.getByRole('link', { name: 'Profile' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/sign-in/)
})

test('the event page: place with a map link, crew names, gear, a phone number to call; closed for others', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.lea)
  await page.goto(`/me/events/${world.one.id}`)
  await expect(page.getByRole('link', { name: 'Open in maps' })).toHaveAttribute('href', /google\.com\/maps.*query=Harbour%2C%20Harbour%20street%201/)
  await expect(page.getByText('Door code of Harbour')).toBeVisible()
  await fits(page) // with a long link in the notes, which can be tapped
  await expect(page.getByRole('link', { name: 'https://drive.google.com/file/d/' })).toHaveAttribute('href', /^https:\/\/drive\.google\.com\/file\/d\/\w+\/view\?usp=sharing$/)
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

test("a long link in the notes does not make the manager's page wider than the phone", async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.owner)
  await page.goto(`/events/${world.one.id}`)
  await expect(page.getByText('drive.google.com')).toBeVisible()
  await fits(page)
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

test('an event that got a new place while the page was open: the place is shown first, then the answer counts', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  const shift = page.getByRole('listitem').filter({ hasText: world.two.name })
  meanwhile('moveToFort', world, world.two.id)
  await shift.getByRole('button', { name: /^Accept/ }).click()
  await expect(shift.getByText('The event is now at Fort, Castle street 1, Skopje. Please answer again.')).toBeVisible()
  await expect(shift.getByRole('link', { name: `${world.two.name}, Fort` })).toBeVisible()
  await shift.getByRole('button', { name: /^Accept/ }).click()
  await expect(shift.getByText('Accepted')).toBeVisible()
  await expect(shift.getByText('Please answer again')).toBeHidden()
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

  // The service worker, without a map that holds the app's source
  expect(await (await request.get('/serwist/sw.js')).text()).not.toContain('sourceMappingURL')
  expect((await request.get('/serwist/sw.js.map')).status()).toBe(404)

  await signInAs(page, 'ana')
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1)
  await copySaved(page)
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL)).toMatch(/\/serwist\/sw\.js$/)
  await page.goto('/profile')
  const stored = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)))).flat())
  // Nothing but the offline page with exactly the files it names, its fonts, and the saved shifts.
  const offlinePage = await (await request.get('/~offline')).text()
  const files = new Set(offlinePage.match(/\/_next\/static\/[^"\\ ]+/g))
  expect(stored.filter((path) => !path.endsWith('.woff2')).sort()).toEqual(['/api/me/events', ...files, '/~offline'].sort())
  expect(stored.filter((path) => path.endsWith('.woff2')).map((path) => path.split('/').at(-1)!.split('.')[0]).sort()).toEqual(['inter-cyrillic-wght-normal', 'inter-latin-wght-normal'])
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
  await page.goto('/profile')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/sign-in/)
  await expect.poll(shown).toEqual([]) // the next person must not read them
})

test('only devices of real push services are saved, and only for people who are signed in', async ({ page, request }) => {
  expect((await request.get('/api/me/events')).status()).toBe(401)
  expect((await request.post('/api/push', { headers: { origin: new URL(test.info().project.use.baseURL!).origin }, data: {} })).status()).toBe(401)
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
