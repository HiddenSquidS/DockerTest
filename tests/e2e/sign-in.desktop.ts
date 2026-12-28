import { expect, test } from '@playwright/test'
import { signInAs } from './sign-in'

test('a wrong password is explained; the owner lands on Home, an employee on My shifts', async ({ page, browser }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/sign-in/)
  await page.getByLabel('Email').fill('owner@demo.example')
  await page.getByLabel('Password').fill('not the password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('do not match')).toBeVisible()
  await signInAs(page, 'owner')
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()

  const other = await (await browser.newContext()).newPage()
  await signInAs(other, 'ana')
  await expect(other).toHaveURL(/\/me$/)
  await other.goto('/')
  await expect(other).toHaveURL(/\/me$/) // manager pages are closed to employees
})

test('signing in leads on to the page that was asked for, but never to another site', async ({ page, browser, baseURL }) => {
  const signIn = async (at: typeof page, who: string) => {
    await at.getByLabel('Email').fill(`${who}@demo.example`)
    await at.getByLabel('Password').fill('demo-password-1')
    await at.getByRole('button', { name: 'Sign in' }).click()
  }
  await page.goto('/events?view=month') // as from a link in an email
  await expect(page).toHaveURL(/sign-in\?next=/)
  await signIn(page, 'manager')
  await expect(page).toHaveURL(`${baseURL}/events?view=month`)
  await page.goto('/sign-in?next=/people') // signed in already
  await expect(page).toHaveURL(`${baseURL}/people`)

  for (const next of ['/%09/evil.example/x', '/%0a/evil.example/x', '//evil.example/x', '/%5cevil.example/x', '/.//evil.example/x']) {
    const other = await (await browser.newContext()).newPage()
    await other.goto(`/sign-in?next=${next}`)
    await signIn(other, 'ana')
    await expect(other).toHaveURL(`${baseURL}/me`)
    await other.goto(`/sign-in?next=${next}`)
    await expect(other).toHaveURL(`${baseURL}/me`)
    await other.context().close()
  }
})

test('Cyrillic is drawn with Macedonian letters, not Bulgarian ones', async ({ page }) => {
  await page.goto('/sign-in')
  await page.getByRole('heading', { level: 1 }).evaluate((h) => (h.textContent = 'Свадба'))
  await page.getByLabel('Email').fill('дигитален')
  const files = await page.evaluate(async () => {
    await document.fonts.ready
    return performance.getEntriesByType('resource').map((r) => r.name.split('/').at(-1)!).filter((name) => name.endsWith('.woff2'))
  })
  expect(files.filter((name) => name.includes('macedonian'))).toHaveLength(2)
  expect(files.filter((name) => name.includes('cyrillic'))).toEqual([])
})

test('the name of the app on the sign-in page is in the banner', async ({ page }) => {
  await page.goto('/sign-in')
  await expect(page.getByRole('banner')).toHaveText('Backline')
})
