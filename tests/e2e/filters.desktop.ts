import { expect, test, type Page } from '@playwright/test'
import { crewData } from './crew-data'
import { signInAs } from './sign-in'

// Filters on a slow connection: a choice shows at once, and the next one adds to it although its page has not come yet.

test.use({ serviceWorkers: 'block' }) // its requests cannot be slowed down

/** From when the page's scripts run: before that, a link loads its page in the ordinary way. */
async function slowly(page: Page, path: RegExp, ms = 1500) {
  await page.waitForFunction(() => Object.keys(document.querySelector('main a, main input')!).some((key) => key.startsWith('__react')))
  await page.route((url) => path.test(url.pathname) && url.searchParams.has('_rsc'), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    await route.continue().catch(() => {}) // given up for a newer one
  })
}
const loading = (page: Page) => page.getByRole('status').filter({ hasText: 'Loading' })
const address = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams)

test('equipment: filters and search add up, and Back undoes them', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/inventory')
  await slowly(page, /^\/inventory$/)
  const [group, category, search] = [page.getByLabel('Group'), page.getByLabel('Category'), page.getByRole('searchbox')]
  const cables = (await category.locator('option').nth(1).getAttribute('value'))!
  await group.selectOption('miscellaneous')
  await expect(loading(page)).toBeVisible()
  await expect(group).toHaveValue('miscellaneous')
  await category.selectOption(cables)
  await expect(group).toHaveValue('miscellaneous')
  await search.pressSequentially('sm 58', { delay: 400 }) // with a pause after the space
  await expect(search).toHaveValue('sm 58')
  await expect(loading(page)).toHaveCount(0, { timeout: 15_000 })
  expect(address(page)).toEqual({ group: 'miscellaneous', category: cables, q: 'sm 58' })
  await expect(search).toHaveValue('sm 58')

  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(search).toHaveValue('')
  await expect(group).toHaveValue('')
  await expect.poll(() => address(page)).toEqual({})
  await page.goBack()
  await expect(search).toHaveValue('sm 58')
  await expect(group).toHaveValue('miscellaneous')

  // A search typed before the page of a filter has come does not take the place of the page before it.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('/profile')
  await page.goto('/inventory')
  await slowly(page, /^\/inventory$/)
  await group.selectOption('miscellaneous')
  await search.fill('sm')
  await expect.poll(() => address(page)).toEqual({ group: 'miscellaneous', q: 'sm' })
  await page.goBack()
  await expect(page).toHaveURL(/\/inventory$/)
  await expect(search).toHaveValue('')
})

test('events: view, cancelled, search and months add up', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/events')
  await slowly(page, /^\/events$/)
  await page.getByRole('link', { name: 'Past' }).click()
  await expect(page.getByRole('link', { name: 'Past' })).toHaveAttribute('aria-current', 'page')
  await expect(loading(page)).toBeVisible()
  await page.getByRole('link', { name: 'Show cancelled events' }).click()
  await page.getByRole('searchbox').fill('hall ')
  await expect.poll(() => address(page).q, { timeout: 15_000 }).toBe('hall')
  await expect(loading(page)).toHaveCount(0, { timeout: 15_000 })
  expect(address(page)).toEqual({ view: 'past', cancelled: '1', q: 'hall' })

  await page.unrouteAll()
  await page.goto('/events?view=month&month=2031-01')
  await slowly(page, /^\/events$/)
  for (let i = 0; i < 3; i++) await page.getByRole('link', { name: 'Next month' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'April 2031' })).toBeVisible({ timeout: 15_000 })
  expect(address(page)).toEqual({ view: 'month', month: '2031-04' })
  await page.goBack()
  await expect(page.getByRole('heading', { level: 2, name: /^(January|February|March) 2031$/ })).toBeVisible() // months that had no time to appear are left out
})

test('an event in the month shows that its page is on its way', async ({ page }) => {
  const data = await crewData()
  const event = await data.event('Slow month', 152)
  await data.close()
  await signInAs(page, 'owner')
  const day = new Date(Date.now() + 152 * 86_400_000).toISOString().slice(0, 7)
  await page.goto(`/events?view=month&month=${day}&q=${encodeURIComponent(event.name)}`)
  await slowly(page, /^\/events\//)
  await page.getByRole('region', { name: /Calendar|month|20\d\d/ }).getByRole('link', { name: new RegExp(event.name) }).first().click()
  await expect(loading(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: event.name })).toBeVisible()
})

test('people: quick typing loses nothing on a slow computer, and "People" in the menu starts again', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/people')
  const browser = await page.context().newCDPSession(page)
  await browser.send('Emulation.setCPUThrottlingRate', { rate: 6 })
  const search = page.getByRole('searchbox')
  for (let i = 0; i < 4; i++) {
    await search.fill('')
    await expect.poll(() => address(page)).toEqual({})
    await search.pressSequentially('ana ilievska')
    await expect.poll(() => address(page)).toEqual({ q: 'ana ilievska' })
    await expect(search).toHaveValue('ana ilievska')
  }
  await browser.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await page.getByRole('main').getByRole('link', { name: 'Ana Ilievska' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ana Ilievska' })).toBeVisible()
  await page.goBack()
  await expect(search).toHaveValue('ana ilievska')
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'People' }).click()
  await expect(search).toHaveValue('')
})
