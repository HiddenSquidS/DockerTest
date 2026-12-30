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

test('two people with one name are told apart, and the button stays above the search row', async ({ page }) => {
  const data = await crewData()
  const event = await data.event('Namesakes', 131)
  await data.shift(event, 'Show', 0, 5)
  const [one, two] = [await data.person('Ivan'), await data.person('Ivan')]
  await data.query(`update employees set phone = '+38970300002' where id = $1`, [two.id])
  for (let i = 0; i < 8; i++) {
    const { id } = await data.person(`Hand ${i}`)
    await data.query(`with t as (insert into teams (company_id, name) select company_id, $2 from employees where id = $1 returning company_id, id) insert into team_members (company_id, team_id, employee_id) select company_id, id, $1 from t`, [id, `Team ${i} ${data.tag}`])
  }
  await page.setViewportSize({ width: 360, height: 640 })
  await signInAs(page, 'owner')
  await page.goto(`/events/${event.id}`)
  await crewSection(page).getByRole('button', { name: 'Add people to Show' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /^Show all \d+ teams$/ }).click()
  const button = dialog.getByRole('button', { name: 'Add people', exact: true })
  // Wherever the list is scrolled to, what lies on top at the middle of the button is the button, or what it stands in: no click lands on a button that is off.
  const covered = await button.evaluate((element) => {
    let scroller = element.parentElement!
    while (scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement!
    const found = []
    for (let top = 0; top < scroller.scrollHeight; top += 20) {
      scroller.scrollTop = top
      const { left, top: y, width, height } = element.getBoundingClientRect()
      const above = document.elementFromPoint(left + width / 2, y + height / 2)
      if (!above?.contains(element) && !element.contains(above)) found.push(top)
    }
    return found
  })
  expect(covered).toEqual([])
  await dialog.getByRole('searchbox').fill('070 300 002')
  await expect(dialog.getByRole('checkbox')).toHaveCount(1)
  await dialog.getByRole('checkbox', { name: `${two.name} (+389 70 300 002)` }).check()
  await dialog.getByRole('button', { name: 'Add 1 person' }).click()
  await expect(crewSection(page).getByText(`${two.name} (+389 70 300 002)`)).toBeVisible()
  await expect(crewSection(page).getByText(one.name)).toHaveCount(1)
  await data.query('delete from teams where name like $1', [`Team % ${data.tag}`]) // other tests count the teams of the demo
  await data.close()
})

test('home fits a phone of 320 px, also with a crew of 150', async ({ page }) => {
  const data = await crewData()
  const people = []
  for (let i = 0; i < 15; i++) people.push(await data.person(`Hand ${i}`))
  const event = await data.event('Huge', 0)
  // Any minute now, so that it stands on the home page before the events of other tests
  await data.query(`update events set starts_at = now() + interval '10 minutes', ends_at = now() + interval '11 hours', gear_out_at = now(), gear_back_at = now() + interval '12 hours' where id = $1`, [event.id])
  for (let i = 0; i < 10; i++) await data.shift(event, `Part ${i}`, i, i + 1, people)
  await signInAs(page, 'owner')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/?attention=all')
  await expect(page.getByText('150 not asked yet')).toBeVisible()
  await expectNoSidewaysScroll(page)
  await data.query(`update events set status = 'cancelled' where id = $1`, [event.id])
  await data.close()
})
