import { expect, test, type Page } from '@playwright/test'
import { gearData } from './gear-data'
import { signInAs } from './sign-in'

let data: Awaited<ReturnType<typeof gearData>>
test.beforeAll(async () => { data = await gearData() })
test.afterAll(() => data.close())

const openEvent = async (page: Page, id: string) => {
  await signInAs(page, 'manager')
  await page.goto(`/events/${id}`)
  return page.getByRole('region', { name: 'Equipment' })
}

test('several items are added with the keyboard, and each is saved', async ({ page }) => {
  const mic = await data.units('Keyboard mic', 'KM', 5)
  const cable = await data.pieces('Keyboard cable', 40)
  const other = await data.event('Busy night', 'confirmed', 500, 505)
  await data.book(other, mic.units[0]!)
  const gear = await openEvent(page, await data.event('Keyboard gig', 'confirmed', 501, 506))

  await expect(gear.getByText('No equipment yet')).toBeVisible()
  await gear.getByRole('button', { name: 'Add equipment' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add equipment' })
  await expect(dialog.getByRole('searchbox')).toBeFocused()
  await page.keyboard.type(mic.name)
  await expect(dialog.getByText('4 of 5 free')).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('3')
  await page.keyboard.press('Enter')
  await expect(dialog.getByText(`Added 3 × ${mic.name}: ${mic.label(2)}, ${mic.label(3)}, ${mic.label(4)}`)).toBeVisible()
  await expect(dialog.getByText('1 of 5 free')).toBeVisible()

  await expect(dialog.getByRole('searchbox')).toBeFocused() // ready for the next one, with the old text selected
  await page.keyboard.type(cable.name)
  await page.keyboard.press('Enter')
  await page.keyboard.type('25')
  await page.keyboard.press('Enter')
  await expect(dialog.getByText(`Added 25 × ${cable.name}`)).toBeVisible()
  await page.keyboard.press('Escape')

  await expect(gear.getByRole('listitem').filter({ hasText: mic.name })).toContainText(`3${mic.name}${mic.label(2)}, ${mic.label(3)}, ${mic.label(4)}`)
  await expect(gear.getByRole('listitem').filter({ hasText: cable.name })).toContainText('25')
})

test('a confirmed event: units that are taken cannot be chosen, and too many pieces are refused with the event that has them', async ({ page }) => {
  const amp = await data.units('Taken amp', 'TA', 2)
  const deck = await data.pieces('Taken deck', 10)
  const holder = await data.event('Holding festival', 'confirmed', 600, 650)
  await data.book(holder, amp.units[0]!)
  await data.query("insert into event_bulk_items (company_id, event_id, item_id, quantity) select company_id, id, $2, 8 from events where id = $1", [holder, deck.item])
  const gear = await openEvent(page, await data.event('Refused gig', 'confirmed', 610, 615))
  await gear.getByRole('button', { name: 'Add equipment' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('searchbox').fill(data.tag)

  await dialog.getByRole('button', { name: `Choose units of ${amp.name}` }).click()
  const taken = dialog.getByRole('checkbox', { name: amp.label(1) })
  await expect(taken).toBeDisabled()
  await expect(taken).toHaveAccessibleName(/Holding festival/)
  await dialog.getByRole('checkbox', { name: amp.label(2) }).check()
  await dialog.getByRole('button', { name: 'Add 1 unit' }).click()
  await expect(dialog.getByText(`Added 1 × ${amp.name}`)).toBeVisible()

  await dialog.getByLabel(`How many ${deck.name}`).fill('3')
  await dialog.getByRole('button', { name: `Add ${deck.name}` }).click()
  const refusal = dialog.getByRole('alert').filter({ hasText: 'Nothing was changed' })
  await expect(refusal).toContainText('2 of 10 are left, you planned 3.')
  await expect(refusal).toContainText(/Holding festival \w+ has 8,/)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(gear.getByText(deck.name)).toHaveCount(0)
})

test('a tentative event: a clash is shown at the line, and swapping the unit solves it', async ({ page }) => {
  const mixer = await data.units('Swap mixer', 'SM', 2)
  await data.book(await data.event('Certain concert', 'confirmed', 700, 710), mixer.units[0]!)
  const plan = await data.event('Uncertain party', 'tentative', 702, 706)
  await data.book(plan, mixer.units[0]!)
  const gear = await openEvent(page, plan)
  await expect(gear.getByText(`${mixer.label(1)} is booked for`)).toContainText('Certain concert')
  await gear.getByRole('button', { name: `Swap ${mixer.label(1)}` }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: mixer.label(2) }).check()
  await dialog.getByRole('button', { name: `Use ${mixer.label(2)}` }).click()
  await expect(page.getByText(`${mixer.label(1)} swapped for ${mixer.label(2)}`)).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(gear.getByText('is booked for')).toHaveCount(0)
  await expect(gear.getByText(mixer.label(2))).toBeVisible()
})

test('a refused item below the visible part of the list comes into view, and nothing says that it was added', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 })
  const items = []
  for (let i = 10; i < 22; i++) items.push(await data.pieces(`Row ${i}`, 5))
  const gear = await openEvent(page, await data.event('Long list', 'confirmed', 1400, 1404))
  await gear.getByRole('button', { name: 'Add equipment' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('searchbox').fill(`row ${data.tag}`)
  await dialog.getByRole('button', { name: `Add ${items[0]!.name}` }).click()
  await expect(dialog.getByText(`Added 1 × ${items[0]!.name}`)).toBeVisible()
  const last = items.at(-1)!
  await dialog.getByLabel(`How many ${last.name}`).fill('9')
  await dialog.getByRole('button', { name: `Add ${last.name}` }).click()
  await expect(dialog.getByRole('alert')).toBeInViewport({ ratio: 1 })
  await expect(dialog.getByText(/^Added/)).toHaveCount(0)
})

test('a confirmed event does not name plans that want its gear; the plan names the event that has it', async ({ page }) => {
  const [desk, cable, riser] = [await data.units('Kept desk', 'KD', 1), await data.pieces('Kept cable', 50), await data.pieces('Old riser', 4)]
  const [firm, plan] = [await data.event('Firm concert', 'confirmed', 1500, 1505), await data.event('Vague gala', 'tentative', 1500, 1505)]
  const pieces = (event: string, item: string, quantity: number) => data.query('insert into event_bulk_items (company_id, event_id, item_id, quantity) select company_id, id, $2, $3 from events where id = $1', [event, item, quantity])
  for (const event of [firm, plan]) {
    await data.book(event, desk.units[0]!)
    await pieces(event, cable.item, 30)
  }
  await pieces(plan, riser.item, 2)
  await data.query('update equipment_items set archived_at = now() where id = $1', [riser.item])
  const gear = await openEvent(page, firm)
  await expect(gear.getByText(desk.label(1))).toBeVisible()
  await expect(gear.getByText(/Vague gala|every plan/)).toHaveCount(0)
  await expect(gear.getByRole('button', { name: /^Swap/ })).toHaveCount(0)
  await page.goto(`/events/${plan}`)
  await expect(gear.getByText(`${desk.label(1)} is booked for`)).toContainText('Firm concert')
  await expect(gear.getByText('20 of 50 are left, you planned 30.')).toBeVisible()
  await expect(page.getByText('It is archived. Take it off this event and add another item.')).toBeVisible()
})

test('own times for all units of an item, and back to the event’s times', async ({ page }) => {
  const pa = await data.units('Early PA', 'EP', 2)
  const event = await data.event('Own times gig', 'confirmed', 800, 810)
  for (const unit of pa.units) await data.book(event, unit)
  const gear = await openEvent(page, event)
  await gear.getByRole('button', { name: `Change ${pa.name}` }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Set times for all 2' }).click()

  const out = dialog.getByRole('group', { name: 'Gear out' })
  const date = await out.getByLabel('Date').inputValue()
  const dayBefore = new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  await out.getByLabel('Date').fill(dayBefore)
  await expect(dialog.getByText('This is outside the event’s gear times')).toBeVisible()
  await dialog.getByRole('button', { name: 'Save times' }).click()
  await expect(page.getByText('Times saved')).toBeVisible()
  await expect(dialog.getByText('Own times:')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(gear.getByText('Own times', { exact: true })).toHaveCount(1)
  await expect(gear.getByText('outside the event’s times')).toBeVisible()

  await gear.getByRole('button', { name: `Change ${pa.name}` }).click()
  await dialog.getByRole('button', { name: 'Set times for all 2' }).click()
  await dialog.getByRole('button', { name: 'Use the event’s times' }).click()
  await expect(dialog.getByText('Own times:')).toHaveCount(0)
})

test('someone else changed the times: the save is refused, and after reloading it works', async ({ page }) => {
  const pa = await data.units('Shared PA', 'SP', 1)
  const event = await data.event('Shared gig', 'confirmed', 900, 910)
  const line = await data.book(event, pa.units[0]!)
  const gear = await openEvent(page, event)
  await gear.getByRole('button', { name: `Change ${pa.name}` }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: `Times of ${pa.label(1)}` }).click()
  await data.query("update event_units set own_gear_out_at = date_trunc('hour', now()) + interval '700 hours', own_gear_back_at = date_trunc('hour', now()) + interval '720 hours' where id = $1", [line])
  await dialog.getByRole('button', { name: 'Save times' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Someone else changed this')
  await dialog.getByRole('button', { name: 'Reload' }).click()
  await expect(dialog.getByRole('button', { name: 'Use the event’s times' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Use the event’s times' }).click()
  await expect(page.getByText('Times saved')).toBeVisible()
})

test('a running event: a broken unit is swapped from now, and removing gear that has left is asked first', async ({ page }) => {
  const mixer = await data.units('Festival mixer', 'FM', 2)
  const event = await data.event('Running festival', 'confirmed', -10, 20)
  await data.book(event, mixer.units[0]!)
  await data.query("update equipment_units set status = 'out_of_service' where id = $1", [mixer.units[0]])
  const gear = await openEvent(page, event)
  await expect(gear.getByText('Out of service')).toBeVisible()
  await gear.getByRole('button', { name: `Swap ${mixer.label(1)} from now` }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: mixer.label(2) }).check()
  await dialog.getByRole('button', { name: `Use ${mixer.label(2)}` }).click()
  await expect(gear.getByText('already back')).toBeVisible()
  await expect(gear.getByText('Out of service')).toHaveCount(0)
  await expect(gear.getByText(mixer.label(2))).toBeVisible()

  await gear.getByRole('button', { name: `Change ${mixer.name}` }).click()
  await dialog.getByRole('button', { name: `Times of ${mixer.label(2)}` }).click()
  const out = dialog.getByRole('group', { name: 'Gear out' })
  await out.getByLabel('Date').fill(await dialog.getByRole('group', { name: 'Gear back' }).getByLabel('Date').inputValue())
  await out.getByLabel('Time').fill(await dialog.getByRole('group', { name: 'Gear back' }).getByLabel('Time').inputValue())
  await expect(dialog.getByText('Gear back must be after gear out.')).toBeVisible()
  await expect(dialog.getByText('This gear may already be out.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Back to the list' }).click()

  await dialog.getByRole('button', { name: `Remove ${mixer.label(2)}` }).click()
  await expect(dialog.getByText('even if it is not back yet')).toBeVisible()
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(gear.getByText(mixer.label(2))).toHaveCount(0)
})

test('gear that is out: going back to the event’s times warns first when they are still ahead', async ({ page }) => {
  const pa = await data.units('Away PA', 'AP', 1)
  const event = await data.event('Still ahead', 'confirmed', 10, 20)
  const line = await data.book(event, pa.units[0]!)
  await data.query("update event_units set own_gear_out_at = date_trunc('hour', now()) - interval '1 hour', own_gear_back_at = date_trunc('hour', now()) + interval '22 hours' where id = $1", [line])
  const gear = await openEvent(page, event)
  await gear.getByRole('button', { name: `Change ${pa.name}` }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: `Times of ${pa.label(1)}` }).click()
  await dialog.getByRole('button', { name: 'Use the event’s times' }).click()
  await expect(dialog.getByText('This gear may already be out.')).toBeVisible()
  const { rows: [saved] } = await data.query('select own_gear_out_at from event_units where id = $1', [line])
  expect(saved.own_gear_out_at).not.toBeNull()
  await dialog.getByRole('button', { name: 'Use the event’s times' }).click()
  await expect(page.getByText('Times saved')).toBeVisible()
})

test('gear that leaves while the page is open is not freed without the warning', async ({ page }) => {
  test.slow() // waits for it to leave, twice
  const gone = (row: unknown) => expect.poll(() => Date.now() > (row as { leaves: Date }).leaves.getTime(), { timeout: 15_000 }).toBe(true)
  const amp = await data.units('Leaving amp', 'LA', 3)
  const event = await data.event('Leaving now', 'confirmed', 5, 9)
  for (const unit of amp.units) await data.book(event, unit)
  await signInAs(page, 'manager')
  const { rows: [row] } = await data.query("update events set gear_out_at = now() + interval '10 seconds' where id = $1 returning gear_out_at as leaves", [event])
  await page.goto(`/events/${event}`)
  const gear = page.getByRole('region', { name: 'Equipment' })
  await gear.getByRole('button', { name: `Change ${amp.name}` }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: `Swap ${amp.label(1)}`, exact: true })).toBeVisible() // still here by the page's clock
  await gone(row)
  const left = async () => (await data.query('select asset_label, has_own_times from event_equipment where event_id = $1 order by asset_label', [event])).rows

  await dialog.getByRole('button', { name: `Remove ${amp.label(1)}` }).click()
  await expect(dialog.getByText('even if it is not back yet')).toBeVisible()
  expect(await left()).toHaveLength(3)
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: amp.name })).toBeVisible()
  expect(await left()).toHaveLength(2)

  // The same for new times, on a page that was opened before it left
  const { rows: [again] } = await data.query("update events set gear_out_at = now() + interval '10 seconds' where id = $1 returning gear_out_at as leaves", [event])
  await page.reload()
  await gear.getByRole('button', { name: `Change ${amp.name}` }).click()
  await dialog.getByRole('button', { name: `Times of ${amp.label(2)}` }).click()
  const [out, back] = [dialog.getByRole('group', { name: 'Gear out' }), dialog.getByRole('group', { name: 'Gear back' })]
  await out.getByLabel('Date').fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10))
  await back.getByLabel('Date').fill(new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10))
  await expect(dialog.getByText('This gear may already be out.')).toHaveCount(0)
  await gone(again)
  await dialog.getByRole('button', { name: 'Save times' }).click()
  await expect(dialog.getByText('This gear may already be out.')).toBeVisible()
  await expect(dialog.getByRole('alert')).toContainText('nothing was saved yet')
  expect((await left()).some((l) => l.has_own_times)).toBe(false)
  await dialog.getByRole('button', { name: 'Save times' }).click()
  await expect(page.getByText('Times saved')).toBeVisible()
  expect((await left()).filter((l) => l.has_own_times)).toHaveLength(1)
})

test('a shortage says who has how many and what is left', async ({ page }) => {
  const cable = await data.pieces('Short cable', 60)
  const hold = (event: string, quantity: number) => data.query('insert into event_bulk_items (company_id, event_id, item_id, quantity) select company_id, id, $2, $3 from events where id = $1', [event, cable.item, quantity])
  await hold(await data.event('Big festival', 'confirmed', 1100, 1110), 30)
  await hold(await data.event('Vague wedding', 'tentative', 1200, 1210), 25)
  const [plan, later] = [await data.event('Short party', 'tentative', 1102, 1106), await data.event('Later party', 'tentative', 1202, 1206)]
  await hold(plan, 40)
  await hold(later, 40)
  const gear = await openEvent(page, plan)
  await expect(gear.getByText('30 of 60 are left, you planned 40.')).toBeVisible()
  await expect(gear.getByText(/^Big festival \w+ has 30,/)).toBeVisible()
  await page.goto(`/events/${later}`)
  await expect(gear.getByText('If every plan goes ahead, 35 of 60 are left. You planned 40.')).toBeVisible()
  await expect(gear.getByText(/^25 also planned for Vague wedding/)).toBeVisible()
})

test('after an update of the app the picker offers to reload, not to try again', async ({ page }) => {
  const event = await data.event('Updated', 'confirmed', 1300, 1304)
  const gear = await openEvent(page, event)
  await page.route(`**/events/${event}`, (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 404, headers: { 'x-nextjs-action-not-found': '1' }, contentType: 'text/plain', body: 'Server action not found.' }) : route.continue())
  await gear.getByRole('button', { name: 'Add equipment' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('alert')).toContainText('The app was updated')
  await expect(dialog.getByRole('button', { name: 'Reload' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Try again' })).toHaveCount(0)
})

test('a finished event is read-only', async ({ page }) => {
  const amp = await data.units('Old amp', 'OA', 1)
  const event = await data.event('Finished gig', 'confirmed', -50, -40)
  await data.book(event, amp.units[0]!)
  const gear = await openEvent(page, event)
  await expect(gear.getByText(amp.label(1))).toBeVisible()
  await expect(gear.getByRole('button')).toHaveCount(0)
})
