import { expect, test } from '@playwright/test'
import { crewData, crewSection } from './crew-data'
import { gearData } from './gear-data'
import { signInAs } from './sign-in'

/** What is left of a small phone above its keyboard */
const aboveKeyboard = { width: 360, height: 400 }

test('with the keyboard open, both pickers show several results', async ({ page }) => {
  const [data, crew] = [await gearData(), await crewData()]
  const items = [await data.pieces('Stand one', 5), await data.pieces('Stand two', 5)]
  const people = []
  for (const name of ['Aco', 'Beti', 'Ceca', 'Dona']) people.push(await crew.person(`Zz ${name}`))
  const event = await crew.event('Keyboard', 150)
  await crew.shift(event, 'Show', 0, 4)
  await signInAs(page, 'manager')
  await page.setViewportSize(aboveKeyboard)
  await page.goto(`/events/${event.id}`)
  const dialog = page.getByRole('dialog')

  await page.getByRole('button', { name: 'Add equipment' }).tap()
  await dialog.getByRole('searchbox').fill(data.tag)
  for (const item of items) await expect(dialog.getByText(item.name)).toBeInViewport({ ratio: 1 })
  await dialog.getByRole('button', { name: 'Close' }).click()

  await crewSection(page).getByRole('button', { name: 'Add people to Show' }).tap()
  await dialog.getByRole('searchbox').fill(crew.tag)
  for (const person of people.slice(0, 3)) await expect(dialog.getByText(person.name)).toBeInViewport({ ratio: 1 })
  await dialog.getByRole('checkbox', { name: people[0]!.name }).check()
  await expect(dialog.getByRole('button', { name: 'Add 1 person' })).toBeInViewport({ ratio: 1 })
  await Promise.all([data.close(), crew.close()])
})

test('messages stay above the menu at the bottom', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Save changes' }).tap()
  const message = page.locator('[data-sonner-toast]')
  const menu = await page.getByRole('navigation', { name: 'Main menu' }).last().boundingBox()
  await expect.poll(async () => { // it slides in from below
    const box = (await message.boundingBox())!
    return box.y > 740 / 2 && box.y + box.height <= menu!.y
  }).toBe(true)
})
