import { expect, test } from '@playwright/test'
import { createEvent, expectNoSidewaysScroll, inDays, setTime, uniqueName } from './events'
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
