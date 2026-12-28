import { expect, test } from '@playwright/test'
import { crewSection } from './crew-data'
import { leaderData } from './leader-data'
import { signInAs } from './sign-in'

test('a clash with an event the leader may not see: only the times, and it can be allowed', async ({ page }) => {
  const world = await leaderData()
  await signInAs(page, world.lea)
  await page.goto(`/team/events/${world.one.id}`)
  const dialog = page.getByRole('dialog')
  await crewSection(page).getByRole('button', { name: 'Add people to Show' }).click()
  await expect(dialog.getByRole('group', { name: 'Busy at this time' })).toContainText('On another shift: another event, ')
  await dialog.getByRole('checkbox', { name: 'Nina Sound' }).check()
  await dialog.getByRole('button', { name: 'Add 1 person' }).click()
  await expect(dialog.getByText('Two shifts at the same time')).toBeVisible()
  await expect(dialog.getByRole('link')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Allow and save' }).click()
  await expect(crewSection(page).getByText(/Same time as another event, .*Allowed by Lea Crew/)).toBeVisible()
  expect(await page.content()).not.toContain('Castle')
})

test('who does not lead a team has no such page, and a manager has their own', async ({ page, browser }) => {
  const world = await leaderData()
  await signInAs(page, world.kim)
  await expect(page.getByRole('link', { name: 'My team' })).toHaveCount(0)
  for (const path of ['/team', `/team/events/${world.one.id}`]) {
    await page.goto(path)
    await expect(page).toHaveURL(/\/me$/)
  }
  const owner = await (await browser.newContext()).newPage()
  await signInAs(owner, world.owner)
  await expect(owner.getByRole('link', { name: 'My team' })).toHaveCount(0)
  await owner.goto('/team')
  await expect(owner.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()

  // A whole team for a shift, by an owner: the team then works on the event
  await owner.goto(`/events/${world.two.id}`)
  const dialog = owner.getByRole('dialog')
  await crewSection(owner).getByRole('button', { name: 'Add people to Show' }).click()
  await dialog.getByRole('checkbox', { name: 'Stage', exact: true }).check()
  await expect(dialog.getByText('Stage is added to the event too.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Add 1 person' }).click()
  await expect(crewSection(owner).getByText('Otto Stage')).toBeVisible()
  await crewSection(owner).getByRole('button', { name: 'Add people to Show' }).click()
  await expect(dialog.getByRole('checkbox', { name: 'Stage', exact: true })).toHaveCount(0) // nobody of it is left to add
  await owner.context().close()
})

test('an old link to an event that is not the team\'s leads to "My team"', async ({ page }) => {
  const world = await leaderData()
  await signInAs(page, world.lea)
  await page.goto(`/team/events/${world.two.id}`)
  await expect(page).toHaveURL(/\/team\?gone=1$/)
  await expect(page.getByText('That event is over, or your team is not on it any more.')).toBeVisible()
})
