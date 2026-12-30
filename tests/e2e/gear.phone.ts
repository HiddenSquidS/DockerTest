import { expect, test } from '@playwright/test'
import { gearData } from './gear-data'
import { signInAs } from './sign-in'

test('on a phone: add gear, change a quantity, remove it, without scrolling sideways', async ({ page }) => {
  const data = await gearData()
  const cable = await data.pieces('Very long cable with a long name for narrow screens', 30)
  const mic = await data.units('Phone mic', 'PM', 3)
  const event = await data.event('Phone gig', 'confirmed', 400, 405)
  await data.close()
  await signInAs(page, 'manager')
  await page.goto(`/events/${event}`)
  const gear = page.getByRole('region', { name: 'Gear' })
  const dialog = page.getByRole('dialog')
  /** Whatever scrolls sideways or cuts its content off: the page, the dialog, or a part of it. */
  const tooWide = () => page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('[role=dialog], [role=dialog] :not(input, select)')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1 && (e === document.documentElement || getComputedStyle(e).overflowX !== 'visible'))
      .map((e) => `${e.tagName}.${e.className} ${e.scrollWidth} > ${e.clientWidth}`))

  await gear.getByRole('button', { name: 'Add gear' }).tap()
  await expect(dialog.getByRole('searchbox')).not.toBeFocused() // the keyboard would hide the list
  await dialog.getByRole('searchbox').fill(data.tag)
  for (const name of [cable.name, mic.name]) {
    await dialog.getByLabel(`How many ${name}`).fill('2')
    await dialog.getByRole('button', { name: `Add ${name}` }).tap()
    await expect(dialog.getByText(`Added 2 × ${name}`)).toBeVisible()
  }
  expect(await tooWide()).toEqual([])
  await dialog.getByRole('button', { name: 'Done' }).tap()
  await expect(gear.getByText(mic.name)).toBeVisible() // its row comes in above the cable and would move the button

  await gear.getByRole('button', { name: `Change ${cable.name}` }).tap()
  await dialog.getByLabel('Quantity').fill('12')
  await dialog.getByRole('button', { name: 'Save' }).tap()
  await expect(page.getByText('Quantity saved')).toBeVisible()
  await expect(dialog.getByText('12 pieces on this event')).toBeVisible()
  expect(await tooWide()).toEqual([])
  await dialog.getByRole('button', { name: `Remove ${cable.name}` }).tap()
  await expect(gear.getByText(cable.name)).toHaveCount(0)
  await expect(gear.getByText(mic.name)).toBeVisible()
  expect(await tooWide()).toEqual([])
})

test('on a phone the label of a unit stays on one line, as on its sticker', async ({ page }) => {
  const data = await gearData()
  const mic = await data.units('Sticker mic', 'MIC', 9)
  const event = await data.event('Sticker gig', 'tentative', 410, 415)
  for (const unit of mic.units) await data.book(event, unit)
  await data.close()
  await page.setViewportSize({ width: 360, height: 740 })
  await signInAs(page, 'manager')
  await page.goto(`/events/${event}`)
  const gear = page.getByRole('region', { name: 'Gear' })
  await expect(gear.getByText(mic.label(9))).toBeVisible()
  /** On how many lines each label stands, wherever the text would break. */
  const lines = await gear.getByText(new RegExp(`^MIC-${data.tag}-\\d,?$`)).evaluateAll((labels) => labels.map((label) => {
    const range = document.createRange()
    range.selectNodeContents(label)
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
  }))
  expect(lines).toEqual(Array(9).fill(1))
})
