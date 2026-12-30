import { expect, test } from '@playwright/test'
import { createEvent, expectNoSidewaysScroll, inDays, setTime, uniqueName } from './events'
import { gearData } from './gear-data'
import { signInAs } from './sign-in'

test('plan, find and move an event on a phone', async ({ page }) => {
  const name = uniqueName('Pocket gig')
  const date = inDays(46)
  await signInAs(page, 'manager')
  await createEvent(page, name, date)
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible()
  await expectNoSidewaysScroll(page)
  const url = page.url()

  await page.goto(`/events?q=${encodeURIComponent(name)}`)
  await expect(page.getByRole('link', { name })).toBeVisible()
  await expectNoSidewaysScroll(page)

  await page.goto(`/events?view=month&month=${date.slice(0, 7)}`)
  await expectNoSidewaysScroll(page)
  await page.getByRole('link', { name, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()

  await page.goto(`${url}/edit`)
  await expectNoSidewaysScroll(page)
  await page.goto(`${url}/move`)
  await setTime(page, 'New start', { date: inDays(47) })
  await expectNoSidewaysScroll(page)
  await page.getByRole('button', { name: 'Move event' }).click()
  await expect(page.getByText('Event moved')).toBeVisible()
})

test('a tap on a day of the month leads to its event in the list', async ({ page }) => {
  const name = uniqueName('Tapped')
  const date = inDays(48)
  await signInAs(page, 'manager')
  await createEvent(page, name, date)
  await page.goto(`/events?view=month&month=${date.slice(0, 7)}&q=${encodeURIComponent(name)}`)
  const day = page.getByRole('region', { name: /^Calendar of/ }).locator(`[role=cell][data-date="${date}"]`)
  expect((await day.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await day.tap()
  await expect(page.getByRole('link', { name, exact: true })).toBeFocused()
  await expect(page.getByRole('link', { name, exact: true })).toBeInViewport()
})

test('a tap on a later day of a long event leads to it, not to another one of its first day; the months stay on one line', async ({ page }) => {
  const data = await gearData()
  // Friday to Sunday in the middle of a month, so that the three days are in one week
  const friday = (year: number) => 10 + ((5 - new Date(Date.UTC(year, 8, 10)).getUTCDay() + 7) % 7)
  const year = new Date().getFullYear() + 1
  const [first, last] = [friday(year), friday(year) + 2]
  const day = (n: number) => `${year}-09-${n}`
  for (const [name, from, to] of [['Morning setup', `${day(first)} 07:00`, `${day(first)} 09:00`], ['Festival', `${day(first)} 12:00`, `${day(last)} 23:00`]] as const) {
    const id = await data.event(name, 'tentative', 900, 902)
    await data.query('update events set starts_at = $2, ends_at = $3, gear_out_at = $2, gear_back_at = $3 where id = $1', [id, `${from} Europe/Skopje`, `${to} Europe/Skopje`])
  }
  await data.close()
  await signInAs(page, 'manager')
  await page.goto(`/events?view=month&month=${year}-09&q=${data.tag}`)
  const grid = page.getByRole('region', { name: /^Calendar of/ })
  await expect(grid.locator('a')).toHaveCount(2)
  const cell = (await grid.locator(`[role=cell][data-date="${day(last)}"]`).boundingBox())!
  const bar = (await grid.locator('a', { hasText: 'Festival' }).boundingBox())!
  expect(bar.x + bar.width).toBeGreaterThan(cell.x)
  await page.touchscreen.tap(cell.x + cell.width / 2, bar.y + bar.height / 2)
  await expect(page.getByRole('link', { name: `Festival ${data.tag}`, exact: true })).toBeFocused()

  const [back, on] = [(await page.getByRole('link', { name: 'Previous month' }).boundingBox())!, (await page.getByRole('link', { name: 'Next month' }).boundingBox())!]
  expect(on.y).toBe(back.y)
})
