import { expect, test } from '@playwright/test'
import { atGoogle, googleAccount } from './google-visit'
import { signInAs } from './sign-in'

test('the installed app lets the way to Google and back through', async ({ page }) => {
  await signInAs(page, 'filip')
  // Now the service worker answers for every page, and only for pages.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await atGoogle(page, null)
  await page.goto('/profile')
  const connect = page.getByRole('link', { name: 'Connect Google' })
  expect((await connect.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const answered: boolean[] = []
  page.context().on('response', (response) => response.url().includes('/api/google/') && answered.push(response.fromServiceWorker()))
  await connect.click()
  await expect(page.getByText('Nothing was changed, because you did not finish at Google')).toBeVisible()
  expect(answered.length).toBeGreaterThan(0)
  expect(answered).not.toContain(true)
})

test('the sign-in page: Google below the form, big enough to tap, nothing sticks out', async ({ page }) => {
  await atGoogle(page, googleAccount())
  await page.goto('/sign-in')
  const button = page.getByRole('link', { name: 'Sign in with Google' })
  const box = (await button.boundingBox())!
  expect(box.height).toBeGreaterThanOrEqual(44)
  expect(box.y).toBeGreaterThan((await page.getByRole('button', { name: 'Sign in' }).boundingBox())!.y)
  await button.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Ask your company to invite you' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
