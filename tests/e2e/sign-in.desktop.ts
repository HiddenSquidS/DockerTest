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
