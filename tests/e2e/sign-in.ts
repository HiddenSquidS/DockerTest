import type { Page } from '@playwright/test'

/** Signs in as one of the demo people: owner, manager, limited (a manager who sees only the team Drivers), ana (leads the Sound crew), filip, sara. */
export async function signInAs(page: Page, who: string) {
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill(`${who}@demo.example`)
  await page.getByLabel('Password').fill('demo-password-1')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname !== '/sign-in')
}
