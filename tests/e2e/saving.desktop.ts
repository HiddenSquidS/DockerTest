import { expect, type Page } from '@playwright/test'
import { crewData, crewSection } from './crew-data'
import { inDays, setTime, uniqueName } from './events'
import { test } from './faulty-proxy'
import { gearData } from './gear-data'
import { signInAs } from './sign-in'

// The connection breaks while something is being saved: nothing is saved twice, and nobody is told what nobody knows.
const ACTIONS = /^\/api\/actions\//
const unknown = 'No answer from the server, so this may or may not have been saved.'
const savedBefore = 'This was already saved the first time'

let data: Awaited<ReturnType<typeof gearData>>
test.beforeAll(async () => { data = await gearData() })
test.afterAll(() => data.close())
const count = async (table: 'events' | 'event_shifts', name: string) => Number((await data.query(`select count(*) from ${table} where name = $1`, [name])).rows[0].count)
const planned = async (item: string) => Number((await data.query('select coalesce(sum(quantity), 0) as sum from event_bulk_items where item_id = $1', [item])).rows[0].sum)

test.beforeEach(({ page }) => signInAs(page, 'manager'))

async function fillEvent(page: Page, name: string) {
  await page.goto('/events/new')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Place').fill('Mladinski klub')
  await setTime(page, 'Start', { date: inDays(50) })
}
const create = (page: Page) => page.getByRole('button', { name: 'Create event' })
const isOnPageOf = (page: Page, name: string) => expect(page.getByRole('heading', { level: 1, name })).toBeVisible()

test('one answer is cut off: the browser asks again by itself, and one press makes one event', async ({ page, line }) => {
  const name = uniqueName('One loss')
  await fillEvent(page, name)
  await page.evaluate(() => fetch('/health').then((r) => r.text())) // it repeats only on a connection it has used before
  line.fail('dropped', ACTIONS, { times: 1 })
  await create(page).click()
  await isOnPageOf(page, name)
  await expect(page.getByText(savedBefore)).toHaveCount(0) // the person pressed once and need not know
  expect(line.failed()).toBe(1)
  expect(await count('events', name)).toBe(1)
})

test('every answer is cut off: the page says that it does not know, and pressing again leads to the one event', async ({ page, line }) => {
  const name = uniqueName('All lost')
  await fillEvent(page, name)
  line.fail('dropped', ACTIONS)
  await create(page).click()
  await expect(page.getByText(unknown)).toBeVisible()
  await create(page).click()
  await expect(create(page)).toBeEnabled()
  await expect(page.getByText(unknown)).toBeVisible()
  line.repair()
  await create(page).click()
  await isOnPageOf(page, name)
  await expect(page.getByText(savedBefore)).toBeVisible()
  expect(await count('events', name)).toBe(1)
})

test('gear: a cut connection adds the quantity once; adding the same again afterwards adds it again', async ({ page, line }) => {
  const cable = await data.pieces('Cut cable', 60)
  await page.goto(`/events/${await data.event('Cut gig', 'confirmed', 1500, 1504)}`)
  await page.getByRole('region', { name: 'Gear' }).getByRole('button', { name: 'Add gear' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add gear' })
  const add = dialog.getByRole('button', { name: `Add ${cable.name}` })
  const how = dialog.getByLabel(`How many ${cable.name}`)
  await dialog.getByRole('searchbox').fill(cable.name)
  await how.fill('5')
  line.fail('dropped', ACTIONS)
  await add.click()
  await expect(dialog.getByText(unknown)).toBeVisible()
  line.repair()
  await add.click()
  await expect(dialog.getByText(`Added 5 × ${cable.name}`)).toBeVisible()
  expect(await planned(cable.item)).toBe(5)
  await how.fill('5')
  await add.click()
  await expect(dialog.getByText('50 of 60 free')).toBeVisible()
  expect(await planned(cable.item)).toBe(10)
})

for (const [kind, what, before] of [['silent', 'the request gets lost', 0], ['lost', 'the answer gets lost', 1]] as const)
  test(`no answer at all, because ${what}: the button is free again, and pressing again works`, async ({ page, line }) => {
    test.setTimeout(90_000)
    const name = uniqueName('No answer')
    await fillEvent(page, name)
    line.fail(kind, ACTIONS)
    await create(page).click()
    await expect(create(page)).toHaveAttribute('aria-busy', 'true')
    await expect(page.getByText(unknown)).toBeVisible({ timeout: 30_000 })
    await expect(create(page)).not.toHaveAttribute('aria-busy')
    await expect(page.getByLabel('Name')).toHaveValue(name)
    expect(await count('events', name)).toBe(before)
    line.repair()
    await create(page).click()
    await isOnPageOf(page, name)
    expect(await count('events', name)).toBe(1)
  })

test('no answer at all: the menu works while waiting and afterwards, and the person hears about it wherever they are', async ({ page, line }) => {
  test.setTimeout(90_000)
  const name = uniqueName('Left alone')
  await fillEvent(page, name)
  line.fail('silent', ACTIONS)
  await create(page).click()
  await page.getByRole('link', { name: 'People' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible()
  await expect(page.getByText(unknown)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('link', { name: 'Inventory' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Inventory' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Inventory' })).toBeVisible()
})

test('saved after the person has left the page: they are told, and stay where they are', async ({ page }) => {
  const name = uniqueName('Slow')
  await fillEvent(page, name)
  await page.route('**/api/actions/events/createEventAction', async (route) => {
    await new Promise((r) => setTimeout(r, 1500))
    await route.continue()
  })
  await create(page).click()
  await page.getByRole('link', { name: 'People' }).first().click()
  await expect(page.getByText('Event created')).toBeVisible()
  await expect(page).toHaveURL(/\/people$/)
})

test('a dialog without an answer can be closed, and the page still works', async ({ page, line }) => {
  test.setTimeout(90_000)
  await page.goto(`/events/${await data.event('Silent shift gig', 'confirmed', 1600, 1604)}`)
  const crew = page.getByRole('region', { name: 'Crew' })
  await crew.getByRole('button', { name: 'Add shift' }).click()
  const dialog = page.getByRole('dialog')
  const name = uniqueName('Rigging')
  await dialog.getByLabel('Name').fill(name)
  line.fail('lost', ACTIONS)
  await dialog.getByRole('button', { name: 'Add shift' }).click()
  await expect(dialog.getByText(unknown)).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Leave without saving' }).click()
  await expect(dialog).toBeHidden()
  await expect(crew.getByRole('heading', { name })).toBeVisible() // it was saved, and closing the dialog shows it
  expect(await count('event_shifts', name)).toBe(1)
})

test('without a connection nothing is sent, and the page says so', async ({ page, context }) => {
  const name = uniqueName('Offline')
  await fillEvent(page, name)
  await context.setOffline(true)
  await create(page).click()
  await expect(page.getByText('No connection, so nothing was saved.')).toBeVisible()
  await context.setOffline(false)
  await create(page).click()
  await isOnPageOf(page, name)
  expect(await count('events', name)).toBe(1)
})

test('two items without an answer: adding the second does not make the first one count as new', async ({ page, line }) => {
  const [one, two] = [await data.pieces('Lost one', 60), await data.pieces('Lost two', 60)]
  await page.goto(`/events/${await data.event('Two rows gig', 'confirmed', 1700, 1704)}`)
  await page.getByRole('region', { name: 'Gear' }).getByRole('button', { name: 'Add gear' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add gear' })
  await dialog.getByRole('searchbox').fill(`Lost ${data.tag}`)
  const add = (item: { name: string }) => dialog.getByRole('button', { name: `Add ${item.name}` })
  line.fail('dropped', ACTIONS)
  await add(one).click()
  await expect(dialog.getByText(unknown)).toHaveCount(1)
  line.repair()
  await add(two).click()
  await expect(dialog.getByText(`Added 1 × ${two.name}`)).toBeVisible()
  await expect(dialog.getByText(unknown)).toHaveCount(1) // still there, and it says that pressing again is safe
  await add(one).click()
  await expect(dialog.getByText(`Added 1 × ${one.name}`)).toBeVisible()
  expect(await planned(one.item)).toBe(1)
})

/** Every action waits until the returned function is called, and then fails. */
async function hold(page: Page) {
  let end = () => {}
  const ended = new Promise<void>((resolve) => { end = resolve })
  await page.route('**/api/actions/**', async (route) => {
    await ended
    await route.abort()
  })
  return end
}

test('a dialog that was closed while waiting: the person still hears that no answer came', async ({ page }) => {
  await page.goto(`/events/${await data.event('Closed dialog gig', 'confirmed', 1800, 1804)}`)
  const dialog = page.getByRole('dialog')

  await page.getByRole('region', { name: 'Crew' }).getByRole('button', { name: 'Add shift' }).click()
  await dialog.getByLabel('Name').fill(uniqueName('Closed'))
  let end = await hold(page)
  await dialog.getByRole('button', { name: 'Add shift' }).click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  end()
  await expect(page.getByText(unknown)).toBeVisible()
  await page.unrouteAll()

  // This one keeps its message for a dialog that is not there any more.
  await page.reload()
  await page.getByRole('button', { name: 'Cancel event' }).click()
  const cancel = dialog.getByRole('button', { name: 'Cancel event' })
  await expect(cancel).toBeVisible()
  end = await hold(page)
  await cancel.click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  end()
  await expect(page.getByText(unknown)).toBeVisible()
})

// Between two presses the page can learn more, such as what the server's clock says or which shifts overlap.
test('an event saved while its preview is on its way: pressing again once that is there is still the same press', async ({ page, line }) => {
  const id = await data.event('Hasty edit', 'confirmed', 1900, 1904)
  await page.goto(`/events/${id}/edit`)
  let show = () => {}
  const shown = new Promise<void>((resolve) => { show = resolve })
  const looked = new Promise<void>((resolve) => page.route('**/api/actions/events/tryEditAction', async (route) => {
    const response = await route.fetch()
    resolve()
    await shown
    await route.fulfill({ response })
  }))
  line.fail('dropped', /editEventAction/)
  await page.getByLabel('Place').fill('New hall')
  await looked
  const save = page.getByRole('button', { name: 'Save changes' })
  await save.click()
  await expect(page.getByText(unknown)).toBeVisible()
  show()
  await expect(page.getByText('Checking gear and crew')).toHaveCount(0)
  line.repair()
  await save.click()
  await expect(page.getByText(savedBefore)).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/events/${id}$`))
})

test('two shifts at once, allowed without an answer: adding the person again is the same press', async ({ page, line }) => {
  const crew = await crewData()
  const ana = await crew.person('Ana')
  await crew.shift(await crew.event('Rival', 210), 'Load-out', 2, 6, [ana])
  const event = await crew.event('Concert', 210)
  await crew.shift(event, 'Show', 0, 5)
  await page.goto(`/events/${event.id}`)
  await crewSection(page).getByRole('button', { name: 'Add people to Show' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: ana.name }).check()
  await dialog.getByRole('button', { name: 'Add 1 person' }).click()
  line.fail('dropped', ACTIONS)
  await dialog.getByRole('button', { name: 'Allow and save' }).click()
  await expect(dialog.getByText(unknown)).toBeVisible()
  line.repair()
  await dialog.getByRole('button', { name: 'Add 1 person' }).click()
  await expect(page.getByText(savedBefore)).toBeVisible()
  await expect(dialog).toBeHidden()
  await crew.close()
})

test('a running event: closing the picker shows gear whose answer got lost', async ({ page, line }) => {
  const cable = await data.pieces('Late cable', 60)
  await page.goto(`/events/${await data.event('Running gig', 'confirmed', -5, 40)}`)
  const gear = page.getByRole('region', { name: 'Gear' })
  await gear.getByRole('button', { name: 'Add gear' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add gear' })
  await dialog.getByRole('searchbox').fill(cable.name)
  await dialog.getByLabel(`How many ${cable.name}`).fill('5')
  line.fail('dropped', ACTIONS)
  await dialog.getByRole('button', { name: `Add ${cable.name}` }).click()
  await expect(dialog.getByText(unknown)).toBeVisible()
  line.repair()
  await dialog.getByRole('button', { name: 'Done' }).click()
  // Opened again, the gear would leave a minute later, so the app could not tell that it is the same.
  await expect(gear.getByRole('listitem').filter({ hasText: cable.name })).toContainText('5')
})

test('a dialog closed while saving and opened again stays open with what was typed', async ({ page }) => {
  const own = await crewData()
  const event = await own.event('Opened again', 220)
  await own.shift(event, 'Show', 0, 5) // with the first shift, the button moves to another place on the page
  await own.close()
  await page.goto(`/events/${event.id}`)
  const crew = crewSection(page)
  const dialog = page.getByRole('dialog')
  let end = () => {}
  const ended = new Promise<void>((resolve) => { end = resolve })
  await page.route('**/api/actions/event-crew/addShift', async (route) => {
    await ended
    await route.continue()
  })
  const [first, second] = [uniqueName('First'), uniqueName('Second')]
  await crew.getByRole('button', { name: 'Add shift' }).click()
  await dialog.getByLabel('Name').fill(first)
  await dialog.getByRole('button', { name: 'Add shift' }).click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await crew.getByRole('button', { name: 'Add shift' }).click()
  await dialog.getByLabel('Name').fill(second)
  end()
  await expect(page.getByText('Changes saved')).toBeVisible()
  await expect(dialog.getByLabel('Name')).toHaveValue(second)
  await dialog.getByRole('button', { name: 'Add shift' }).click()
  await expect(dialog).toBeHidden()
  for (const name of [first, second]) await expect(crew.getByRole('heading', { name })).toBeVisible()
})
