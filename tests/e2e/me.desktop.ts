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
  await expect(page.getByText('To stop SMS, remove the number')).toBeVisible()

  // What was just saved is where the next save starts from: nobody else changed it.
  await page.getByLabel('Phone').fill('070 111 222')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByLabel('Phone')).toHaveValue('+389 70 111 222')
  await page.getByLabel('Name').fill('   ')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Enter a name.')).toBeVisible()
  await expect(page.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true')
  await page.goto(`/me/events/${world.one.id}`)
  await expect(page.getByText('Kim Changed (you)').first()).toBeVisible()
})

test('profile open on two devices: the older page does not bring the old number back, and keeps what was typed', async ({ page, browser }) => {
  const world = makeWorld()
  const other = await (await browser.newContext()).newPage()
  for (const device of [page, other]) {
    await signInAs(device, world.kim)
    await device.goto('/profile')
  }
  await other.getByLabel('Phone').fill('070 987 654')
  await other.getByRole('button', { name: 'Save changes' }).click()
  await expect(other.getByText('Changes saved')).toBeVisible()
  await page.getByLabel('Name').fill('Kim Changed')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Someone else changed this in the meantime')).toBeVisible()
  await expect(page.getByLabel('Name')).toHaveValue('Kim Changed')
  await page.reload()
  await expect(page.getByLabel('Phone')).toHaveValue('+389 70 987 654')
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
  await change('demo-password-1', 'x'.repeat(200)) // not cut off without a word
  await expect(page.getByText('Use at most 128 characters.')).toBeVisible()
  await expect(page.getByLabel('New password')).toHaveValue('x'.repeat(200))
  await change('demo-password-1', ' '.repeat(12))
  await expect(page.getByText('A password cannot be only spaces.')).toBeVisible()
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
