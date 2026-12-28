import { expect, test, type Page } from '@playwright/test'
import { createEvent, inDays, setTime, uniqueName } from './events'
import { accept, addPerson, invitationLink, query, unique } from './people'
import { signInAs } from './sign-in'

// Teams on events: chosen in the form, shown as tags, a filter of the list, and all that a limited manager sees (BR-18).

const main = (page: Page) => page.getByRole('main')
const team = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true })
const filter = (page: Page) => page.getByLabel('Team', { exact: true })

async function eventWithTeam(page: Page, name: string, days: number, ...teams: string[]) {
  await page.goto('/events/new')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Place').fill('Depot')
  await setTime(page, 'Start', { date: inDays(days) })
  for (const one of teams) await team(page, one).check()
  await page.getByRole('button', { name: 'Create event' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  return new URL(page.url()).pathname
}

test('teams are chosen on a new event, changed later, and shown on its page and in the list', async ({ page }) => {
  const name = uniqueName('Two teams')
  await signInAs(page, 'manager')
  const path = await eventWithTeam(page, name, 160, 'Sound crew', 'Drivers')
  for (const one of ['Drivers', 'Sound crew']) await expect(main(page).getByText(one, { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Teams (optional)' })).toBeVisible()
  await expect(team(page, 'Sound crew')).toBeChecked()
  await expect(team(page, 'Drivers')).toBeChecked()
  await expect(team(page, 'Lighting')).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  await team(page, 'Drivers').uncheck()
  await team(page, 'Lighting').check()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page).toHaveURL(new RegExp(`${path}$`))
  await expect(main(page).getByText('Lighting', { exact: true })).toBeVisible()
  await expect(main(page).getByText('Drivers', { exact: true })).toHaveCount(0)

  await page.goto(`/events?q=${encodeURIComponent(name)}`)
  const row = main(page).getByRole('listitem').filter({ hasText: name })
  await expect(row).toContainText('Lighting')
  await expect(row).toContainText('Sound crew')
  await expect(row).not.toContainText('Drivers')
})

test('the team filter adds up with the search and the views, and says when a team has no events', async ({ page }) => {
  const [tag, crew] = [unique(), `Riggers ${unique()}`]
  await signInAs(page, 'manager')
  await page.goto('/people/teams')
  await page.getByRole('button', { name: 'New team' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill(crew)
  await page.getByRole('dialog').getByRole('button', { name: 'Create team' }).click()
  await expect(page.getByRole('heading', { level: 1, name: crew })).toBeVisible()

  await page.goto('/events')
  await filter(page).selectOption(crew)
  await expect(page.getByText(`No events ahead for ${crew}`)).toBeVisible()
  await page.getByRole('link', { name: 'All teams' }).click()
  await expect(filter(page).locator('option:checked')).toHaveText('All teams')
  await expect(main(page).getByRole('link', { name: 'Ohrid Summer Stage' })).toBeVisible()

  await eventWithTeam(page, `With ${tag}`, 161, crew)
  await createEvent(page, `Without ${tag}`, inDays(161))
  await page.goto('/events')
  await filter(page).selectOption(crew)
  await expect(main(page).getByRole('link', { name: `With ${tag}` })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Ohrid Summer Stage' })).toHaveCount(0)
  await page.getByRole('searchbox').fill(tag)
  await page.getByRole('button', { name: 'Search' }).click()
  await expect(page).toHaveURL(/[?&]q=/)
  await expect(main(page).getByRole('link', { name: `With ${tag}` })).toBeVisible()
  await expect(main(page).getByRole('link', { name: `Without ${tag}` })).toHaveCount(0)
  await filter(page).selectOption('All teams')
  await expect(main(page).getByRole('link', { name: `Without ${tag}` })).toBeVisible()

  await filter(page).selectOption(crew)
  await expect(main(page).getByRole('link', { name: `Without ${tag}` })).toHaveCount(0)
  await page.getByRole('link', { name: 'Past' }).click()
  await expect(page.getByRole('link', { name: 'Past' })).toHaveAttribute('aria-current', 'page')
  await expect(filter(page).locator('option:checked')).toHaveText(crew)
})

test('a manager limited to a team sees only its events, and another one is not there', async ({ page, browser }) => {
  const name = uniqueName('Hidden')
  const other = await (await browser.newContext()).newPage()
  await signInAs(other, 'manager')
  const path = await eventWithTeam(other, name, 162, 'Sound crew')

  await signInAs(page, 'limited')
  await page.goto('/events')
  await expect(main(page).getByRole('link', { name: 'Ohrid Summer Stage' })).toBeVisible()
  await expect(page.getByText(name)).toHaveCount(0)
  await expect(filter(page)).toHaveCount(0) // one team: nothing to choose
  await page.goto(`/events?q=${encodeURIComponent(name)}`)
  await expect(main(page).getByRole('link', { name })).toHaveCount(0)
  for (const address of [path, `${path}/edit`]) {
    await page.goto(address)
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
    await expect(page.getByText(name)).toHaveCount(0)
  }

  // Once their team is on it, it is theirs, but the other team is not named.
  await other.goto(`${path}/edit`)
  await team(other, 'Drivers').check()
  await other.getByRole('button', { name: 'Save changes' }).click()
  await expect(other).toHaveURL(new RegExp(`${path}$`))
  await expect(main(other).getByText('Drivers', { exact: true })).toBeVisible()
  await page.goto(path)
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await expect(main(page).getByText('Drivers', { exact: true })).toBeVisible()
  await expect(page.getByText('Sound crew')).toHaveCount(0)
  await other.context().close()
})

test('the event of a limited manager keeps one of their teams', async ({ page }) => {
  const name = uniqueName('Transport')
  await signInAs(page, 'limited')
  await page.goto('/events/new')
  await expect(page.getByRole('group', { name: 'Teams', exact: true })).toBeVisible()
  await expect(team(page, 'Drivers')).toBeChecked()
  await expect(team(page, 'Sound crew')).toHaveCount(0)
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Place').fill('Depot')
  await setTime(page, 'Start', { date: inDays(163) })
  await team(page, 'Drivers').uncheck()
  await page.getByRole('button', { name: 'Create event' }).click()
  await expect(page.getByText('Choose at least one team.')).toBeVisible()
  await expect(team(page, 'Drivers')).toBeFocused()
  await page.keyboard.press('Space')
  await page.getByRole('button', { name: 'Create event' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()

  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await team(page, 'Drivers').uncheck()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Choose at least one team.')).toBeVisible()
  await expect(team(page, 'Drivers')).toBeFocused()
})

test('a limited manager without a team is told what to do', async ({ page, browser }) => {
  const email = `${unique()}@example.com`
  await signInAs(page, 'owner')
  await addPerson(page, { name: `Nov ${unique()}`, email })
  const person = await accept(browser, await invitationLink(page))
  await query(`update employees set role = 'manager', sees_only_teams = true where email = $1`, [email]) // as after their last team was deleted
  for (const path of ['/events', '/events/new', '/people']) {
    await person.goto(path)
    await expect(person.getByText('You are not in a team yet')).toBeVisible()
    await expect(person.getByRole('main').getByRole('link', { name: /^(New event|Add person)$/ })).toHaveCount(0)
  }
  await person.context().close()
})
