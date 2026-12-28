import type { Browser, Page } from '@playwright/test'
import { Client } from 'pg'
import { testUrls } from '../integration/database'

export const password = 'four words in a row'
export const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** The database of the running server, for what no screen shows: the link in an email, or a shift to start from. */
export async function query<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  const db = new Client({ connectionString: testUrls(`backline_e2e_${process.env.E2E_PORT ?? '3100'}`).admin })
  await db.connect()
  try {
    return (await db.query<T>(text, values)).rows
  } finally {
    await db.end()
  }
}

/** Fills in "Add person" and ends on the page of the new person. */
export async function addPerson(page: Page, person: { name: string; email?: string; phone?: string }) {
  await page.goto('/people/new')
  await page.getByLabel('Full name').fill(person.name)
  if (person.phone) await page.getByLabel('Phone').fill(person.phone)
  if (person.email) await page.getByLabel('Email').fill(person.email)
  await page.getByRole('button', { name: 'Add person' }).click()
  await page.getByRole('heading', { level: 1, name: person.name }).waitFor()
}

export async function invitationLink(page: Page) {
  await page.getByRole('button', { name: /^Get (new )?link to copy/ }).click()
  await page.getByText('Link ready to send').waitFor()
  return page.getByLabel('Invitation link').inputValue()
}

/** Opens the link on another device and chooses the password. */
export async function accept(browser: Browser, link: string) {
  const page = await (await browser.newContext()).newPage()
  await page.goto(link)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Save password and sign in' }).click()
  await page.waitForURL(/\/me$/)
  return page
}
