import { expect, type Page } from '@playwright/test'

/** "2027-03-12", so many days from today */
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
export const uniqueName = (name: string) => `${name} ${Math.random().toString(36).slice(2, 8)}`

const time = (page: Page, group: string | RegExp) => page.getByRole('group', { name: group, exact: true })
export async function setTime(page: Page, group: string, change: { date?: string; time?: string }) {
  if (change.date) await time(page, group).getByLabel('Date').fill(change.date)
  if (change.time) await time(page, group).getByLabel('Time').fill(change.time)
}
export async function expectTime(page: Page, group: string, date: string, clock: string) {
  await expect(time(page, group).getByLabel('Date')).toHaveValue(date)
  await expect(time(page, group).getByLabel('Time')).toHaveValue(clock)
}

/** Digit by digit: day, month, year. On the way the field is empty or says another day, or the year 0002. */
export async function typeDate(page: Page, group: string, date: string) {
  await time(page, group).getByLabel('Date').click({ position: { x: 14, y: 14 } })
  await page.keyboard.type(date.split('-').reverse().join(''))
}

/** Creates an event from 20:00 to 23:00 and ends on its page. */
export async function createEvent(page: Page, name: string, date: string) {
  await page.goto('/events/new')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Place').fill('Mladinski klub')
  await setTime(page, 'Start', { date })
  await page.getByRole('button', { name: 'Create event' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

export async function expectNoSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
}
