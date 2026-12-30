import { expect, test, type Page } from '@playwright/test'
import { crewData } from './crew-data'
import { createEvent, inDays, uniqueName } from './events'
import { gearData } from './gear-data'
import { unique } from './people'
import { signInAs } from './sign-in'

// What was typed is not lost by accident: the ways out of a page and out of a dialog.
const question = (page: Page) => page.getByRole('dialog', { name: 'Leave without saving?' })
const menu = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name })
const stay = async (page: Page) => {
  await question(page).getByRole('button', { name: 'Go back' }).click()
  await expect(question(page)).toBeHidden()
}

test('a full form asks before it is left by a link, by Back and by loading again, and only while something is typed', async ({ page }) => {
  await signInAs(page, 'manager')
  await menu(page, 'Events').click()
  await page.getByRole('link', { name: 'New event' }).click()
  const name = page.getByLabel('Name')
  await expect(name).toBeVisible()
  await menu(page, 'People').click()
  await expect(page).toHaveURL(/\/people$/) // nothing typed, nothing asked
  await page.goBack()

  await name.fill('Half a gig')
  await menu(page, 'People').click()
  await expect(question(page)).toBeVisible()
  await stay(page)
  await page.evaluate(() => history.back())
  await expect(question(page)).toBeVisible()
  await stay(page)
  await expect(page).toHaveURL(/\/events\/new$/)
  await expect(name).toHaveValue('Half a gig')

  const asked = page.waitForEvent('dialog')
  void page.evaluate(() => location.reload())
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await expect(name).toHaveValue('Half a gig')

  await name.fill('')
  await menu(page, 'Inventory').click()
  await expect(page).toHaveURL(/\/inventory$/) // as it was at first

  await page.goBack()
  await name.fill('Half a gig')
  await page.evaluate(() => history.back())
  await question(page).getByRole('button', { name: 'Leave without saving' }).click()
  await expect(page).not.toHaveURL(/\/events\/new$/)
  await expect(question(page)).toBeHidden()
})

test('every page with a full form asks, and none does after saving', async ({ page }) => {
  const crew = await crewData()
  const person = await crew.person('Leaver')
  await crew.close()
  await signInAs(page, 'owner')
  const event = uniqueName('Leaving')
  await createEvent(page, event, inDays(60)) // saved: its page came without a question
  const eventPage = page.url()
  const changes: [string, () => Promise<unknown>][] = [
    [`${eventPage}/edit`, () => page.getByLabel('Name').fill('Other name')],
    [`${eventPage}/move`, () => page.getByRole('group', { name: 'New start' }).getByLabel('Time').fill('19:00')],
    ['/inventory/new', () => page.getByLabel('Name').fill('Half an amp')],
    ['/people/new', () => page.getByLabel('Full name').fill('Half a person')],
    ['/settings', () => page.getByLabel('Company name').fill('Half a company')],
    ['/profile', () => page.getByLabel('Name').fill('Half a name')],
    [`/people/${person.id}`, async () => {
      await page.getByRole('button', { name: 'Edit' }).click()
      await page.getByRole('dialog').getByLabel('Full name').fill('Half a person')
    }],
  ]
  for (const [address, change] of changes) {
    await page.goto(address)
    await change()
    const asked = page.waitForEvent('dialog', { timeout: 5000 }).catch(() => null)
    void page.evaluate(() => location.reload())
    const dialog = await asked
    expect(dialog?.type(), address).toBe('beforeunload')
    await Promise.all([page.waitForEvent('load'), dialog!.accept()])
  }

  let asked = 0
  page.on('dialog', (dialog) => { asked++; void dialog.accept() })
  await page.goto('/profile')
  const name = page.getByLabel('Name')
  const before = await name.inputValue()
  await name.fill(`${before} X`)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.locator('[data-sonner-toast]')).toBeVisible()
  await name.fill(before)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(2)
  await page.reload()
  await page.goto('/people/new')
  await page.getByLabel('Full name').fill(`Saved ${unique()}`)
  await page.getByRole('button', { name: 'Add person' }).click()
  await expect(page).not.toHaveURL(/\/people\/new$/)
  await page.reload()
  expect(asked).toBe(0)
})

test('Back on an Android phone closes the dialog, not the page, and the next one too', async ({ page }) => {
  // No test can press that button. The browser calls the newest watcher that is open, and so does this.
  await page.addInitScript(() => {
    const open: CloseWatcher[] = []
    const Real = window.CloseWatcher!
    window.CloseWatcher = class extends Real {
      constructor() { super(); open.push(this) }
      destroy() { super.destroy(); open.splice(open.indexOf(this), 1) }
    }
    Object.assign(window, { pressBack: () => { const watcher = open.pop(); if (watcher) watcher.close(); return !!watcher } })
  })
  const pressBack = () => page.evaluate(() => (window as unknown as { pressBack: () => boolean }).pressBack())
  await signInAs(page, 'manager')
  await createEvent(page, uniqueName('Back'), inDays(61))
  expect(await pressBack()).toBe(false) // without a dialog, Back is the browser's
  const [address, add] = [page.url(), page.getByRole('button', { name: 'Add shift' })]
  for (let i = 0; i < 2; i++) {
    await add.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(await pressBack()).toBe(true)
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(add).toBeFocused()
  }
  expect(await pressBack()).toBe(false)
  expect(page.url()).toBe(address)
})

test('an update of the app does not take away what is typed: the page says so instead of loading again', async ({ page }) => {
  await signInAs(page, 'filip')
  await page.goto('/profile')
  await page.route('**/api/actions/me/**', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, headers: { ...answer.headers(), 'x-build': 'next-one' } })
  })
  let loads = 0
  page.on('load', () => loads++)
  // As the server of another build answers: Next.js then loads the whole page.
  await page.route((url) => url.searchParams.has('_rsc') && url.pathname === '/profile', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, headers: { ...answer.headers(), 'content-type': 'text/html' } })
  })
  await page.getByLabel('Current password').fill('half a password')
  const phone = page.getByLabel('Phone')
  await phone.fill(await phone.inputValue() + ' ')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('The app was updated.')).toBeVisible()
  await expect(page.getByLabel('Current password')).toHaveValue('half a password')
  expect(loads).toBe(0)
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect.poll(() => loads).toBe(1)
})

test('on paper an event keeps its bars and colours, without the menu and the buttons', async ({ page }) => {
  await signInAs(page, 'manager')
  await page.goto('/events')
  await page.getByRole('link', { name: 'Skopje Jazz Evening' }).click()
  const bar = page.locator('#content .bg-go').first()
  await expect(bar).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible()
  await expect(bar).toBeVisible()
  expect(await bar.evaluate((element) => getComputedStyle(element).getPropertyValue('print-color-adjust'))).toBe('exact')
  await expect(page.locator('nav:visible, button:visible')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Move event' })).toHaveCount(0)
})

test('a window with something typed in it asks before Escape, the cross or loading again closes it', async ({ page }) => {
  await signInAs(page, 'manager')
  await createEvent(page, uniqueName('Windows'), inDays(62))
  const [window, shift, notes] = [page.getByRole('dialog').first(), page.getByRole('button', { name: 'Add shift' }), page.getByRole('button', { name: 'Add notes' })]
  await shift.click()
  await page.keyboard.press('Escape')
  await expect(window).toBeHidden() // nothing typed, nothing asked

  for (const [open, field] of [[shift, 'Name'], [notes, 'Notes']] as const) {
    await open.click()
    await window.getByLabel(field).fill('Half a text')
    await page.keyboard.press('Escape')
    await stay(page)
    await expect(window.getByLabel(field)).toHaveValue('Half a text')
    const asked = page.waitForEvent('dialog')
    void page.evaluate(() => location.reload())
    await (await asked).dismiss()
    await window.getByRole('button', { name: 'Close' }).click()
    await question(page).getByRole('button', { name: 'Leave without saving' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(open).toBeFocused()
  }
  await notes.click()
  await expect(window.getByLabel('Notes')).toHaveValue('')
  await window.getByLabel('Notes').fill('Whole text')
  await window.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0) // saved, nothing asked
})

test('after an update of the app the page loads again once the message is read, and not under an open window', async ({ browser }) => {
  // Without a service worker, which would answer in place of the page.route() below
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const page = await context.newPage()
  await signInAs(page, 'manager')
  await createEvent(page, uniqueName('Updated'), inDays(63))
  const { pathname } = new URL(page.url())
  await page.route('**/api/actions/events/**', async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, headers: { ...answer.headers(), 'x-build': 'next-one' } })
  })
  await page.route((url) => url.searchParams.has('_rsc') && url.pathname === pathname, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, headers: { ...answer.headers(), 'content-type': 'text/html' } })
  })
  const loads: number[] = []
  page.on('load', () => loads.push(Date.now()))
  const save = async (open: string, text: string) => {
    await page.getByRole('button', { name: open }).click()
    await page.getByRole('dialog').getByLabel('Notes').fill(text)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Notes saved')).toBeVisible()
    return Date.now()
  }
  const shown = await save('Add notes', 'One')
  await expect.poll(() => loads.length).toBe(1)
  expect(loads[0]! - shown).toBeGreaterThan(2000)

  await save('Edit notes', 'Two')
  await page.getByRole('button', { name: 'Add shift' }).click()
  await expect(page.getByText('The app was updated.')).toBeVisible()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(loads).toHaveLength(1)
  await context.close()
})

test('on paper long lists are whole, filters are left out, and the month keeps its colours', async ({ page }) => {
  const [crew, gear] = [await crewData(), await gearData()]
  const event = await crew.event('Printed', 126)
  const people = []
  for (let i = 10; i < 22; i++) people.push(await crew.person(`Hand ${i}`))
  await crew.shift(event, 'Build', 0, 5, people)
  const mic = await gear.units('Printed mic', 'PM', 16)
  for (const unit of mic.units) await gear.book(event.id, unit)
  await crew.confirm(event)
  await crew.close()
  await gear.close()
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  const names = page.getByRole('region', { name: 'Crew', exact: true }).getByText(/^Hand \d+/)
  const labels = page.getByRole('region', { name: 'Gear', exact: true }).getByText(new RegExp(`^PM-${gear.tag}-\\d+,?$`))
  await expect(names.filter({ visible: true })).toHaveCount(8)
  await expect(labels.filter({ visible: true })).toHaveCount(12)
  await page.emulateMedia({ media: 'print' })
  await expect(names.filter({ visible: true })).toHaveCount(12)
  await expect(labels.filter({ visible: true })).toHaveCount(16)

  await page.goto(`/events?view=month&month=${inDays(126).slice(0, 7)}`)
  const bar = page.locator('.month-view a.confirmed').first()
  await expect(bar).toHaveCSS('background-color', 'rgb(219, 234, 254)')
  await expect(page.locator('select:visible, input:visible')).toHaveCount(0)
  expect((await page.locator('main').boundingBox())!.x).toBeLessThan(100) // no empty column for the menu
  await page.goto('/people')
  await expect(page.getByRole('link', { name: people[0]!.name })).toBeVisible()
  await expect(page.locator('select:visible, input:visible')).toHaveCount(0)
})

/** The browser's own questions, all answered with yes */
const browserAsked = (page: Page) => {
  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.type())
    void dialog.accept()
  })
  return asked
}

// Only this on its page: afterwards Chromium's own "Open the phone app?" stands over it and takes every click.
test('calling a number while something is typed is not leaving', async ({ page }) => {
  await signInAs(page, 'sara')
  await page.goto('/profile')
  const asked = browserAsked(page)
  await page.getByLabel('Name', { exact: true }).fill('Half a name')
  const call = page.waitForRequest((request) => request.url().startsWith('tel:'))
  await page.locator('a[href^="tel:"]').first().click()
  await call
  expect(asked).toEqual([])
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Half a name')
  await page.reload()
  expect(asked).toEqual(['beforeunload']) // a page that is really left still asks
})

test('signing out with something typed asks before the login ends, and then goes through', async ({ page }) => {
  await signInAs(page, 'sara')
  await page.goto('/profile')
  const asked = browserAsked(page)
  await page.getByLabel('Name', { exact: true }).fill('Half a name')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await stay(page)
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Half a name')
  expect((await page.request.get('/profile', { maxRedirects: 0 })).status()).toBe(200) // still signed in
  await page.getByRole('button', { name: 'Sign out' }).click()
  await question(page).getByRole('button', { name: 'Leave without saving' }).click()
  await expect(page).toHaveURL(/\/sign-in/)
  expect(asked).toEqual([])
})
