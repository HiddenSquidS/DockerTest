import { expect, test, type Page } from '@playwright/test'
import { accept, addPerson, invitationLink, unique } from './people'
import { signInAs } from './sign-in'

const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)

test('people and invitations on a phone, without sideways scrolling', async ({ page, browser }) => {
  const id = unique()
  const name = `Aleksandar Konstantinovski-Dimitrievski ${id}`
  await signInAs(page, 'owner')
  await addPerson(page, { name, email: `aleksandar.konstantinovski.dimitrievski-${id}@example.com`, phone: '071 234 567' })
  const link = await invitationLink(page)
  await fits(page)
  await page.getByRole('button', { name: 'Edit' }).click()
  await fits(page)
  await page.getByRole('button', { name: 'Go back' }).click()

  const guest = await (await browser.newContext({ viewport: { width: 360, height: 740 } })).newPage()
  await guest.goto(link)
  await expect(guest.getByRole('heading', { name: `Welcome, ${name}` })).toBeVisible()
  await fits(guest)
  const theirs = await accept(browser, link)
  await expect(theirs.getByRole('heading', { level: 1, name: 'My shifts' })).toBeVisible()

  await page.goto('/people')
  await page.getByLabel('Search by name').fill(`${id}`)
  await expect(page.getByRole('link', { name })).toBeVisible()
  await expect(page.getByText('Signed up')).toHaveCount(1)
  await expect(page.getByRole('link', { name: '+389 71 234 567' })).toHaveAttribute('href', 'tel:+38971234567')
  await fits(page)
  const email = page.getByRole('link', { name: `aleksandar.konstantinovski.dimitrievski-${id}@example.com` }).locator('span')
  expect(await email.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true) // not cut off
  for (const path of ['/settings', '/people/new', '/people/teams', '/forgot-password', '/reset-password']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await fits(page)
  }
})
