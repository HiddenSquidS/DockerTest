import { expect, test, type Page } from '@playwright/test'
import { bookOnEvent, createItem, unique, unitAction } from './inventory'
import { signInAs } from './sign-in'

const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)

test('at 360 px nothing scrolls sideways, also with long names, and the bookings are one tap away', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/inventory')
  await fits(page)
  await page.goto('/inventory/new')
  await fits(page)
  const name = `${unique('Donaudampfschifffahrtsgesellschaft')} loudspeaker with a very long name`
  await createItem(page, name)
  await expect(page.getByRole('button', { name: 'Only count the number instead' })).toBeVisible()
  await fits(page)
  const labels = [`${unique('LONGLABEL').replace(' ', '')}-WAREHOUSE-SHELF-14-0001`, unique('P').replace(' ', '')]
  await page.getByRole('button', { name: 'Add units' }).click()
  await page.getByText('From a list').click()
  await page.getByLabel('Labels, one per line').fill(labels.map((l, i) => `${l}\tSERIAL-NUMBER-WITHOUT-ANY-SPACES-00000000${i}`).join('\n'))
  await page.getByRole('button', { name: 'Add 2 units' }).click()
  await expect(page.getByText('2 units, all in service')).toBeVisible()
  await fits(page)
  const event = `${unique('Internationales')} Musikfestival am See`
  await bookOnEvent(event, name, { labels })
  await unitAction(page, labels[1]!, 'Take out of service')
  await expect(page.getByRole('dialog').getByRole('link', { name: event })).toBeVisible()
  await fits(page)
  await page.getByRole('dialog').getByLabel('What is wrong, or where is it?').fill('Missing since the last event')
  await page.getByRole('dialog').getByRole('button', { name: 'Take out of service' }).click()
  await expect(page.getByText('Missing since the last event')).toBeVisible()
  await page.getByRole('link', { name: 'See 1 booking' }).click()
  await expect(page.locator('#bookings').getByRole('link', { name: event })).toBeInViewport()
  await fits(page)
  await page.goto(`/inventory?q=${labels[1]}`)
  await expect(page.getByRole('listitem').filter({ hasText: name }).getByText('1 out of service')).toBeVisible()
  await fits(page)
})
