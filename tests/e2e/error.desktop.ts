import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { faultyProxy } from './faulty-proxy'
import { serverWithoutDatabase } from './other-server'
import { signInAs } from './sign-in'

test('a page that fails or does not exist has its content in "main", and a way to the start page', async ({ browser }) => {
  const [line, broken] = [await faultyProxy(), await serverWithoutDatabase()]
  const context = await browser.newContext({ baseURL: line.url, serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    await signInAs(page, 'manager')
    const home = page.getByRole('main').getByRole('link', { name: 'Go to the start page' })
    for (const address of ['/events/abc', `/people/${randomUUID()}`, '/people/teams/%00', '/inventory/abc', '/nope']) { // with the menu around it, and without
      await page.goto(address)
      await expect(page.getByRole('main').getByRole('heading', { name: 'Page not found' }), address).toBeVisible()
      await expect(page.locator('main'), address).toHaveCount(1)
      await expect(home).toBeVisible()
    }
    line.fail(broken.port)
    await page.goto('/events')
    await expect(page.getByRole('main').getByRole('heading', { name: 'This page could not be loaded' })).toBeVisible()
    line.repair()
    await home.click()
    await expect(page).toHaveURL(`${line.url}/`)
    await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible()
  } finally {
    await context.close()
    line.close()
    broken.stop()
  }
})

test('after a short fault of the server, "Try again" brings the page back', async ({ browser }) => {
  const [line, broken] = [await faultyProxy(), await serverWithoutDatabase()]
  // Without a service worker, which has pages of its own for the crew
  const context = await browser.newContext({ baseURL: line.url, serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    const failed = page.getByRole('heading', { name: 'This page could not be loaded' })
    for (const [who, link, path] of [['manager', 'Events', '/events'], ['ana', 'Profile', '/profile'], ['ana', 'My shifts', '/me']] as const) {
      await context.clearCookies()
      await signInAs(page, who)
      await page.goto(path === '/me' ? '/profile' : '/me')
      const heading = page.getByRole('heading', { level: 1, name: link })
      for (const open of [() => page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: link }).click(), () => page.goto(path)]) {
        line.fail(broken.port)
        await open()
        await expect(failed).toBeVisible()
        await page.getByRole('button', { name: 'Try again' }).click()
        // Still away. The button is busy until that is known; repaired sooner, this first try would bring the page back.
        await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled()
        await expect(failed).toBeVisible()
        line.repair()
        // The crew's page looks for the server by itself too.
        if (path !== '/me') await page.getByRole('button', { name: 'Try again' }).click()
        else await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect(heading).toBeVisible()
      }
    }
  } finally {
    await context.close()
    line.close()
    broken.stop()
  }
})
