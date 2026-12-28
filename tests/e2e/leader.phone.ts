import { expect, test } from '@playwright/test'
import { crewSection, expectNoSidewaysScroll } from './crew-data'
import { leaderData } from './leader-data'
import { signInAs } from './sign-in'

test('a team leader finds the events of the team, puts the team on a shift and records an answer', async ({ page }) => {
  const world = await leaderData()
  await signInAs(page, world.lea)
  await expect(page).toHaveURL(/\/me$/)
  await page.getByRole('navigation', { name: 'Main menu' }).last().getByRole('link', { name: 'My team' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'My team' })).toBeVisible()
  const events = page.getByRole('main').getByRole('listitem')
  await expect(events).toHaveCount(2)
  await expect(events.first()).toContainText(world.one.name)
  await expect(events.first()).toContainText('3 without an answer') // Kim twice and Lea; Otto is of another team
  await expect(events.last()).toContainText('Tentative')
  await expect(page.getByText(world.two.name)).toHaveCount(0)
  await expectNoSidewaysScroll(page)

  // The plan: the whole team, but not Lea herself
  await events.last().getByRole('link').click()
  await expect(page.getByRole('heading', { level: 1, name: world.plan.name })).toBeVisible()
  await expect(page.getByText('This event is not certain yet')).toBeVisible()
  const crew = crewSection(page)
  const dialog = page.getByRole('dialog')
  for (const name of ['Add shift', 'Edit shift Show', 'Add equipment', 'Edit']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
  await crew.getByRole('button', { name: 'Add people to Show' }).tap()
  await dialog.getByRole('checkbox', { name: 'Sound', exact: true }).check()
  await expect(dialog.getByRole('checkbox', { name: 'Nina Sound' })).toBeChecked()
  await expect(dialog.getByText('Otto')).toHaveCount(0)
  await expect(dialog.getByText('added to the event too')).toHaveCount(0) // the team is on it
  await dialog.getByRole('checkbox', { name: 'Lea Crew' }).uncheck()
  await dialog.getByRole('button', { name: 'Add 1 person' }).tap()
  await expect(crew.getByText('2 not asked yet')).toBeVisible()
  await expectNoSidewaysScroll(page)

  // The confirmed event: everyone is there, and only the own people can be called and changed
  await page.getByRole('link', { name: 'My team' }).first().click()
  await events.first().getByRole('link').click()
  await expect(crew.getByText('Otto Stage')).toBeVisible()
  await expect(crew.getByRole('button', { name: /Change Otto/ })).toHaveCount(0)
  await crew.getByRole('button', { name: 'Change Kim Crew on Set-up' }).tap()
  await expect(dialog.getByRole('link', { name: /^Call/ })).toHaveAttribute('href', 'tel:+38970200002')
  await expect(dialog.getByRole('link', { name: /^Email/ })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Record a yes' }).tap()
  await expect(crew.getByText(/recorded by Lea Crew/)).toBeVisible()
  await expectNoSidewaysScroll(page)
})

test('without a connection "My team" says so and shows the own shifts, as every page that is not saved', async ({ page, context }) => {
  const world = await leaderData()
  await signInAs(page, world.lea)
  await expect.poll(() => page.evaluate(async () => (await caches.match('/api/me/events')) !== undefined)).toBe(true)
  await page.goto('/team')
  await expect(page.getByRole('heading', { level: 1, name: 'My team' })).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByText(/Offline\. Last updated/)).toBeVisible() // the open page stays
  await expect(page.getByText(world.plan.name)).toBeVisible()
  await page.goto('/team')
  await expect(page.getByText('This page needs a connection. These are your saved shifts.')).toBeVisible()
  await expect(page.getByText(world.plan.name)).toHaveCount(0) // nothing about the team is kept on the phone
  await context.setOffline(false)
  await expect(page.getByRole('heading', { level: 1, name: 'My team' })).toBeVisible({ timeout: 40_000 })
})
