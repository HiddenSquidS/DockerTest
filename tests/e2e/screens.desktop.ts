import { expect, test, type Page } from '@playwright/test'
import { crewData, crewSection } from './crew-data'
import { gearData } from './gear-data'
import { unique } from './inventory'
import { signInAs } from './sign-in'

// What all screens of a manager have in common: focus, dialogs, links and messages.

const focused = (page: Page) => page.evaluate(() => (document.activeElement === document.body ? 'nothing' : document.activeElement!.textContent))

test('the keyboard focus stays, or goes to the heading of the section when the button has gone', async ({ page }) => {
  const data = await crewData()
  const event = await data.event('Focus', 140)
  await signInAs(page, 'owner')

  await page.goto('/settings')
  await page.getByRole('button', { name: 'Save changes' }).press('Enter')
  await expect(page.getByText('Changes saved')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeFocused()

  // "Add shift" moves when the first shift is there; "Confirm event" goes away with the plan.
  await page.goto(`/events/${event.id}`)
  await crewSection(page).getByRole('button', { name: 'Add shift' }).press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: 'Add shift' }).press('Enter')
  await expect(crewSection(page).getByRole('heading', { name: 'Whole event' })).toBeVisible()
  await expect.poll(() => focused(page)).toMatch(/Add shift|Crew/)
  await page.getByRole('button', { name: 'Confirm event' }).press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm event' }).press('Enter')
  await expect(page.getByRole('button', { name: 'Confirm event' })).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  for (const [path, field] of [['/inventory/new', 'Name'], ['/people/new', 'Full name'], ['/events/new', 'Name']] as const) {
    await page.goto(path)
    await expect(page.getByLabel(field, { exact: true })).toBeFocused()
  }
  await data.close()
})

test('a busy button keeps the focus and sends nothing twice', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/inventory/new')
  const name = unique('Once only')
  await page.getByLabel('Name', { exact: true }).fill(name)
  let sent = 0
  await page.route('**/api/actions/inventory/createItem', async (route) => {
    sent++
    await new Promise((resolve) => setTimeout(resolve, 600))
    await route.continue()
  })
  const create = page.getByRole('button', { name: 'Create item' })
  await create.press('Enter')
  await expect(create).toHaveAttribute('aria-disabled', 'true')
  await expect(create).toBeFocused()
  await page.keyboard.press('Enter')
  await page.getByLabel('Name', { exact: true }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  expect(sent).toBe(1)
})

test('a tap beside a dialog closes it only while nothing was typed', async ({ page }) => {
  const data = await crewData()
  const event = await data.event('Notes', 141)
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'Add notes' }).click()
  await expect(async () => {
    await page.mouse.click(5, 5) // a dialog notices this only a moment after it opened
    await expect(dialog).toBeHidden({ timeout: 1000 })
  }).toPass()

  await page.getByRole('button', { name: 'Add notes' }).click()
  await dialog.getByLabel('Notes').fill('Parking behind the hall')
  await page.mouse.click(5, 5)
  await expect(dialog.getByLabel('Notes')).toHaveValue('Parking behind the hall')
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(dialog).toBeHidden()

  // Looking for something is no change
  await crewSection(page).getByRole('button', { name: 'Add shift' }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Add gear' }).click()
  await dialog.getByRole('searchbox').fill('mic')
  await dialog.getByLabel('Group').selectOption('Musical')
  await expect(async () => {
    await page.mouse.click(5, 5)
    await expect(dialog).toBeHidden({ timeout: 1000 })
  }).toPass()
  await data.close()
})

test('every link of "Needs attention" leads to a part of the page that exists', async ({ page }) => {
  const data = await gearData()
  const mixer = await data.units('Lost mixer', 'LM', 1)
  const event = await data.event('Anchors', 'confirmed', 1000, 1004)
  await data.book(event, mixer.units[0]!)
  await data.query("update equipment_units set status = 'out_of_service' where id = $1", [mixer.units[0]])
  await data.close()
  await signInAs(page, 'owner')
  await page.goto('/?attention=all')
  const links = await page.getByRole('region', { name: 'Needs attention' }).getByRole('link').evaluateAll((all) => all.map((a) => a.getAttribute('href')!).filter((href) => href.includes('#')))
  expect(links).toContain(`/events/${event}#gear`)
  // One link of each kind; the demo company has many events.
  const kinds = new Map(links.map((href) => [href.split('#')[1]!.split('-')[0], href]))
  for (const href of kinds.values()) {
    await page.goto(href)
    await expect(page.locator(`[id="${href.split('#')[1]}"]`)).toBeInViewport()
  }
})

test('a link shows that the next page is on its way', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.route('**/people?*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await route.continue()
  })
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'People' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(0)
})

test('the company name is in the banner, and messages come up at the bottom', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/settings')
  await expect(page.getByRole('banner').first()).toContainText(await page.getByLabel('Company name').inputValue())
  await page.getByRole('button', { name: 'Save changes' }).click()
  const box = await page.getByText('Changes saved').boundingBox()
  expect(box!.y).toBeGreaterThan(page.viewportSize()!.height / 2)
})

test('the hours of the timeline stay inside it and apart from each other', async ({ page }) => {
  const data = await crewData()
  const event = await data.event('Hours', 142)
  await data.close()
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  const timeline = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Timeline' }) })
  const list = (await timeline.getByRole('list').boundingBox())!
  const hours = await timeline.getByText(/^\d\d:\d\d$/).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left, r.right] as const))
  expect(hours.length).toBeGreaterThan(5)
  for (const [i, [left]] of hours.entries()) if (i) expect(left).toBeGreaterThan(hours[i - 1]![1])
  expect(hours.at(-1)![1]).toBeLessThanOrEqual(list.x + list.width)
})
