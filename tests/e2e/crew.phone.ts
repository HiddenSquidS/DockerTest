import { expect, test } from '@playwright/test'
import { crewData, crewSection, expectNoSidewaysScroll } from './crew-data'
import { signInAs } from './sign-in'

test('on a phone: one person on several shifts, a no, and asking again', async ({ page }) => {
  const data = await crewData()
  const [vera, busy] = [await data.person('Vera', null), await data.person('Someone with a rather long name')]
  const event = await data.event('Open air', 130)
  await data.shift(event, 'Load at the warehouse', -8, -4)
  await data.shift(event, 'Show', 0, 5, [busy])
  await data.confirm(event)
  await signInAs(page, 'owner')
  await expectNoSidewaysScroll(page) // home
  await page.goto(`/events/${event.id}`)
  await expectNoSidewaysScroll(page)
  const crew = crewSection(page)
  const dialog = page.getByRole('dialog')

  await crew.getByRole('button', { name: 'Add someone to several shifts' }).click()
  await dialog.getByLabel('Person').selectOption({ label: vera.name })
  await expect(dialog.getByText(`Without email or push, the app reaches ${vera.name} only by SMS`)).toBeVisible()
  await dialog.getByRole('checkbox', { name: 'Load at the warehouse' }).check()
  await dialog.getByRole('checkbox', { name: 'Show' }).check()
  await dialog.getByLabel('Job on Show').fill('Lights')
  await dialog.getByRole('button', { name: 'Add to 2 shifts' }).click()
  await expect(page.getByText(`${vera.name} added to 2 shifts.`, { exact: true })).toBeVisible() // and nobody gets a message

  await crew.getByRole('button', { name: `Change ${vera.name} on Show` }).click()
  await dialog.getByRole('button', { name: 'Record a no' }).click()
  await expect(crew.getByText('1 without an answer, 1 declined')).toBeVisible()
  await crew.getByRole('button', { name: `Change ${vera.name} on Show` }).click()
  await dialog.getByRole('button', { name: 'Ask again' }).click()
  await expect(crew.getByText('2 without an answer')).toBeVisible()
  await expect(crew.getByText(/Asked again/)).toBeVisible()
  await expectNoSidewaysScroll(page)
  await data.close()
})
