import { expect, test } from '@playwright/test'
import { makeWorld } from './me-world'
import { signInAs } from './sign-in'

test('profile: own name and phone; a wrong number is explained', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  await page.getByRole('link', { name: 'Profile' }).click()
  await page.getByLabel('Name').fill('Kim Changed')
  await page.getByLabel('Phone').fill('12')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('This is not a valid phone number')).toBeVisible()
  await expect(page.getByLabel('Name')).toHaveValue('Kim Changed')
  await page.getByLabel('Phone').fill('070 987 654')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Changes saved')).toBeVisible()
  await expect(page.getByLabel('Phone')).toHaveValue('+389 70 987 654')
  await expect(page.getByText('To stop text messages, remove the number')).toBeVisible()
  await page.goto(`/me/events/${world.one.id}`)
  await expect(page.getByText('Kim Changed (you)').first()).toBeVisible()
})

test('changing the password needs the current one and signs out other devices', async ({ page, browser }) => {
  const world = makeWorld()
  const other = await (await browser.newContext()).newPage()
  await signInAs(other, world.kim)
  await signInAs(page, world.kim)
  await page.goto('/profile')
  const change = async (current: string, next: string) => {
    await page.getByLabel('Current password').fill(current)
    await page.getByLabel('New password').fill(next)
    await page.getByRole('button', { name: 'Change password' }).click()
  }
  await change('not my password', 'a brand new password')
  await expect(page.getByText('The current password is not right')).toBeVisible()
  await change('demo-password-1', 'short')
  await expect(page.getByText('Use at least 12 characters.')).toBeVisible()
  await change('demo-password-1', 'a brand new password')
  await expect(page.getByText('Password changed. All other devices are signed out.')).toBeVisible()
  await expect(page.getByLabel('Current password')).toHaveValue('')

  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible()
  await other.goto('/me')
  await expect(other).toHaveURL(/sign-in/)
})

test('owners work shifts too: My shifts and Profile are open to them', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.owner)
  await page.getByRole('link', { name: 'My shifts' }).click()
  await expect(page.getByText('No shifts yet')).toBeVisible()
  await page.getByRole('link', { name: 'Profile' }).click()
  await expect(page.getByText('You can change where messages go on your page under People')).toBeVisible()
})
