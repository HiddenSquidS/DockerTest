import { expect, test } from '@playwright/test'
import { crewData, crewSection } from './crew-data'
import { expectTime, typeDate } from './events'
import { signInAs } from './sign-in'

test('a manager plans the crew: first shift, people, a clash, then answers and new times', async ({ page }) => {
  const data = await crewData()
  const [ana, boris] = [await data.person('Ana'), await data.person('Boris')]
  const rival = await data.event('Rival', 100)
  await data.shift(rival, 'Load-out', 2, 6, [boris])
  const event = await data.event('Concert', 100)
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  const crew = crewSection(page)
  const dialog = page.getByRole('dialog')

  await crew.getByRole('button', { name: 'Add shift' }).click()
  await expect(dialog.getByLabel('Name')).toHaveValue('Whole event')
  await expect(dialog.getByLabel('Time').first()).toHaveValue('10:00') // gear out to gear back
  await expect(dialog.getByLabel('Time').last()).toHaveValue('02:00')
  await dialog.getByLabel('Name').fill(' ')
  await dialog.getByRole('button', { name: 'Add shift' }).click()
  await expect(dialog.getByText('Give the shift a name.')).toBeVisible()
  await expect(dialog.getByLabel('Name')).toBeFocused()
  await dialog.getByLabel('Name').fill('Whole event')
  await dialog.getByRole('button', { name: 'Add shift' }).click()
  await expect(crew.getByRole('heading', { name: 'Whole event' })).toBeVisible()

  await crew.getByRole('button', { name: 'Add people to Whole event' }).click()
  await expect(dialog.getByRole('group', { name: 'Busy at this time' })).toContainText(`Load-out (${rival.name}, tentative)`)
  await dialog.getByRole('checkbox', { name: ana.name }).check()
  await dialog.getByLabel(`Job of ${ana.name}`).fill('Sound')
  await dialog.getByRole('checkbox', { name: boris.name }).check()
  await dialog.getByRole('button', { name: 'Add 2 people' }).click()
  await expect(dialog.getByText('Two shifts at the same time')).toBeVisible()
  await expect(dialog).toContainText(`Load-out (${rival.name}, tentative)`)
  await dialog.getByRole('button', { name: 'Allow and save' }).click()
  await expect(dialog).toBeHidden()
  await expect(crew.getByText('2 not asked yet')).toBeVisible()
  await expect(crew.getByText('Sound', { exact: true })).toBeVisible()
  await expect(crew.getByText(/Same time as Load-out.*Allowed by Elena Stojanovska/)).toBeVisible()

  await data.confirm(event)
  await page.reload()
  await expect(crew.getByText('2 without an answer')).toBeVisible()
  await crew.getByRole('button', { name: `Change ${ana.name} on Whole event` }).click()
  await dialog.getByRole('button', { name: 'Record a yes' }).click()
  await expect(crew.getByText('1 accepted, 1 without an answer')).toBeVisible()
  await expect(crew.getByText(/recorded by Elena Stojanovska/)).toBeVisible()

  await crew.getByRole('button', { name: 'Edit shift Whole event' }).click()
  await dialog.getByLabel('Time').first().fill('09:00')
  await expect(dialog.getByText(`${ana.name} accepted the old times and will be asked again.`)).toBeVisible()
  await expect(dialog.getByText("This is outside the event's gear times")).toBeVisible()
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await dialog.getByRole('button', { name: 'Allow and save' }).click() // the clash with the new times is asked about again
  await expect(crew.getByText('Time changed')).toHaveCount(2)
  await expect(crew.getByText('2 without an answer')).toBeVisible()
  await expect(crew.getByText(/Outside the gear times/)).toBeVisible()

  await crew.getByRole('button', { name: `Change ${boris.name} on Whole event` }).click()
  await dialog.getByRole('button', { name: 'Take off this shift' }).click()
  await expect(page.getByText(`${boris.name} taken off Whole event. 1 person gets a message.`)).toBeVisible()
  await expect(crew.getByText(boris.name)).toBeHidden()

  await crew.getByRole('button', { name: 'Edit shift Whole event' }).click()
  await dialog.getByRole('button', { name: 'Delete shift' }).click()
  await expect(dialog).toContainText(`${ana.name} is told that this shift is cancelled.`)
  await dialog.getByRole('button', { name: 'Delete shift' }).click()
  await expect(crew.getByText('No shifts yet')).toBeVisible()
  await data.close()
})

test('someone else changed the shift: nothing is overwritten, and the latest version shows after closing', async ({ page }) => {
  const data = await crewData()
  const event = await data.event('Two managers', 110)
  const shift = await data.shift(event, 'Show', 0, 4)
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  await crewSection(page).getByRole('button', { name: 'Edit shift Show' }).click()
  await data.query(`update event_shifts set name = 'Main show' where id = $1`, [shift])
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill('My name')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Someone else changed this shift')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Leave without saving' }).click()
  await expect(crewSection(page).getByRole('heading', { name: 'Main show' })).toBeVisible()
  await data.close()
})

test('the shift dialogs name whom the app cannot reach, with the number to call', async ({ page }) => {
  const data = await crewData()
  const [ana, vera, nada] = [await data.person('Ana'), await data.person('Vera', null), await data.person('Nada', null)]
  await data.query('update employees set phone = null where id = $1', [nada.id])
  const event = await data.event('Unreachable', 140)
  await data.shift(event, 'Stage', 0, 5, [ana, vera, nada])
  await data.confirm(event)
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  const crew = crewSection(page)
  const dialog = page.getByRole('dialog')
  const missed = dialog.getByRole('status').filter({ hasText: 'The app cannot reach these people. Call them yourself.' })

  await crew.getByRole('button', { name: `Change ${vera.name} on Stage` }).click()
  await expect(dialog.getByText(`The app cannot tell ${vera.name}. Please do it yourself.`)).toBeVisible() // no SMS for this
  await page.keyboard.press('Escape')
  await crew.getByRole('button', { name: `Change ${ana.name} on Stage` }).click()
  await expect(dialog.getByText(`${ana.name} gets a message about it.`)).toBeVisible()
  await page.keyboard.press('Escape')

  await crew.getByRole('button', { name: 'Edit shift Stage' }).click()
  await dialog.getByLabel('Time').first().fill('17:00')
  await expect(dialog.getByText(`${ana.name} and ${vera.name} will be told the new times.`)).toBeVisible() // she by SMS
  await expect(missed).toContainText(`${nada.name}: no phone number`)
  await dialog.getByRole('button', { name: 'Delete shift' }).click()
  await expect(dialog).toContainText(`${ana.name} and ${vera.name} are told that this shift is cancelled.`)
  await expect(missed).toContainText(nada.name)
  await data.close()
})

test('a shift that got its crew while the question was open is not deleted: the question names them first', async ({ page }) => {
  const data = await crewData()
  const [ana, event] = [await data.person('Ana'), await data.event('Overtaken', 141)]
  const shift = await data.shift(event, 'Show', 0, 4)
  await data.confirm(event)
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  await crewSection(page).getByRole('button', { name: 'Edit shift Show' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Delete shift' }).click()
  await expect(dialog).toContainText('nobody gets a message')
  await data.query('insert into shift_assignments (company_id, event_id, shift_id, employee_id) select company_id, event_id, id, $2 from event_shifts where id = $1', [shift, ana.id])
  await dialog.getByRole('button', { name: 'Delete shift' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Someone else changed this shift or its crew.')
  await expect(dialog).toContainText(`${ana.name} is told that this shift is cancelled.`)
  await dialog.getByRole('button', { name: 'Delete shift' }).click()
  await expect(page.getByText('Show deleted. 1 person gets a message.')).toBeVisible()
  await data.close()
})

test('a wrong year or a name that is too long is marked at its field', async ({ page }) => {
  const data = await crewData()
  const event = await data.event('Wrong year', 142)
  await data.shift(event, 'Show', 0, 4)
  await data.close()
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  await crewSection(page).getByRole('button', { name: 'Edit shift Show' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill('x'.repeat(101))
  await dialog.getByLabel('Date').last().fill('2099-07-01')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog.getByText('Use at most 100 characters.')).toBeVisible()
  await expect(dialog.getByRole('group', { name: 'Ends' })).toContainText('Check the year. It can be at most 10 years from now.')
  await expect(dialog.getByLabel('Name')).toBeFocused()
})

test('the end day of a shift follows the start day that is typed', async ({ page }) => {
  const data = await crewData()
  const event = await data.event('Typed', 127)
  const year = new Date().getFullYear() + 2
  await data.query(`update events set starts_at = $2, ends_at = $3, gear_out_at = $2, gear_back_at = $3 where id = $1`, [event.id, `${year}-03-31 18:00 Europe/Skopje`, `${year}-03-31 23:00 Europe/Skopje`])
  await data.close()
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  await crewSection(page).getByRole('button', { name: 'Add shift' }).click()
  for (const date of [`${year}-02-15`, `${year - 1}-12-31`, `${year + 1}-04-15`]) {
    await typeDate(page, 'Starts', date)
    await expectTime(page, 'Starts', date, '18:00')
    await expectTime(page, 'Ends', date, '23:00')
  }
})

test('a big shift shows eight people and whoever declined, and the rest on request; links lead past it', async ({ page }) => {
  const data = await crewData()
  const people = []
  for (let i = 10; i < 21; i++) people.push(await data.person(`Hand ${i}`))
  const event = await data.event('Big build', 125)
  const shift = await data.shift(event, 'Build', 0, 5, people)
  await data.confirm(event)
  await data.query("update shift_assignments set response = 'declined', responded_at = now(), responded_by = employee_id where shift_id = $1 and employee_id = $2", [shift, people[10]!.id])
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  const names = crewSection(page).getByText(/^Hand \d+/).filter({ visible: true })
  await expect(names).toHaveCount(9)
  await expect(names.last()).toHaveText(people[10]!.name)
  await crewSection(page).getByRole('button', { name: 'Show all 11' }).click()
  await expect(names).toHaveCount(11)
  await crewSection(page).getByRole('button', { name: 'Show fewer' }).click()
  await expect(names).toHaveCount(9)
  await expect(page.getByRole('link', { name: 'Crew (11)' })).toBeVisible()
  await page.getByRole('link', { name: 'Gear (0)' }).click()
  await expect(page.getByRole('heading', { name: 'Gear', exact: true })).toBeInViewport()
  await data.close()
})

test('links in "Needs attention" lead to the right part of the event page', async ({ page }) => {
  await signInAs(page, 'owner')
  await page.goto('/?attention=all')
  const demo = page.getByRole('region', { name: 'Needs attention' }).getByRole('listitem').filter({ hasText: /Skopje Jazz Evening|Школски концерт/ })
  const links = await demo.getByRole('link').evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute('href')!).filter((href) => href.includes('#')))])
  expect(links.map((href) => href.replace(/.*#([a-z]+).*/, '$1'))).toEqual(expect.arrayContaining(['gear', 'shift']))
  for (const href of links) {
    await page.goto(href)
    await expect(page.locator(`[id="${href.split('#')[1]}"]`)).toBeInViewport()
  }
})

test('home and event page list what needs attention until it is solved', async ({ page }) => {
  const data = await crewData()
  const helper = await data.person('Helper', null)
  const event = await data.event('Festival', 120)
  await data.shift(event, 'Stage', 0, 5, [helper])
  await data.confirm(event)
  await data.query(`update notification_deliveries d set status = 'skipped', last_error = 'no_address' from notifications n where n.id = d.notification_id and n.employee_id = $1`, [helper.id])
  await signInAs(page, 'owner')
  await page.goto('/?attention=all')
  const list = page.getByRole('region', { name: 'Needs attention' }).getByRole('listitem').filter({ hasText: event.name })
  await expect(list).toContainText(`${helper.name} did not get our message`)
  await expect(list.getByRole('link', { name: 'Call +389 70 300 001' })).toHaveAttribute('href', 'tel:+38970300001')
  await list.getByRole('button', { name: `I told them: ${helper.name}` }).click()
  await expect(list).not.toContainText('did not get our message')
  await expect(list).toContainText(`${helper.name} has not answered for Stage`)

  await list.getByRole('link', { name: 'Open shift Stage' }).click()
  await expect(page).toHaveURL(new RegExp(`/events/${event.id}#shift-`))
  // On the event's own page the same link scrolls there every time, not only the first
  await page.setViewportSize({ width: 1200, height: 300 })
  const shiftTop = () => page.locator(`[id="${new URL(page.url()).hash.slice(1)}"]`).evaluate((shift) => Math.round(shift.getBoundingClientRect().top))
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => window.scrollTo(0, 0))
    expect(await shiftTop()).toBeGreaterThan(300)
    await page.getByRole('region', { name: 'Needs attention' }).getByRole('link', { name: 'Open shift Stage' }).click()
    await expect.poll(shiftTop).toBeLessThan(50)
  }
  await crewSection(page).getByRole('button', { name: `Change ${helper.name} on Stage` }).click()
  await page.getByRole('button', { name: 'Record a yes' }).click()
  await expect(crewSection(page).getByText('1 accepted')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Needs attention' })).toBeHidden()
  await data.close()
})

test('a plan with a no from before counts it as a no, also in the timeline', async ({ page }) => {
  const data = await crewData()
  const people = [await data.person('Asked'), await data.person('Refused')]
  const event = await data.event('Restored', 130)
  const shift = await data.shift(event, 'Stage', 0, 5, people)
  await data.query("update shift_assignments set response = 'declined', responded_at = now() where shift_id = $1 and employee_id = $2", [shift, people[1]!.id])
  await data.close()
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  await expect(page.getByText('1 not asked yet, 1 declined')).toBeVisible()
})
