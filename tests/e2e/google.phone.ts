import { expect, test } from '@playwright/test'
import { atGoogle, googleAccount } from './google-visit'
import { signInAs } from './sign-in'

test('the installed app lets the way to Google and back through', async ({ page }) => {
  await signInAs(page, 'filip')
  // Now the service worker answers for every page, and only for pages.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  const answered: { path: string; status: number; byWorker: boolean }[] = []
  page.context().on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (path.startsWith('/api/google/')) answered.push({ path, status: response.status(), byWorker: response.fromServiceWorker() })
  })
  // The way back alone, before atGoogle(): with that, Playwright shows the page a redirect ends on in place of the redirect.
  await page.goto('/api/google/callback?state=none')
  await expect(page).toHaveURL(/\/profile/)
  expect(answered).toEqual([{ path: '/api/google/callback', status: 302, byWorker: false }])

  await atGoogle(page, null)
  await page.goto('/profile')
  const connect = page.getByRole('link', { name: 'Connect Google' })
  expect((await connect.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await connect.click()
  await expect(page.getByText('Nothing was changed, because you did not finish at Google')).toBeVisible()
  expect(answered.filter((a) => a.path === '/api/google/start')).toEqual([{ path: '/api/google/start', status: 200, byWorker: false }])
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
