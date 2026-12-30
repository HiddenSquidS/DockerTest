import { expect, test } from '@playwright/test'
import { addPerson, unique } from './people'
import { signInAs } from './sign-in'

test('make a team, add people and a leader, use it as a filter, and delete it', async ({ page }) => {
  const id = unique()
  const [team, name] = [`Riggers ${id}`, `Riste ${id}`]
  await signInAs(page, 'manager')
  await addPerson(page, { name })
  await page.goto('/people')
  await page.getByRole('navigation', { name: 'People and teams' }).getByRole('link', { name: 'Teams' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Teams' })).toBeVisible()
  await expect(page.getByText('Leader: Ana Ilievska')).toBeVisible()

  await page.getByRole('button', { name: 'New team' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Name')).toBeFocused()
  await dialog.getByLabel('Name').fill('x'.repeat(81))
  await expect(dialog.getByText('Use at most 80 characters.')).toBeVisible()
  await dialog.getByLabel('Name').fill('')
  await page.keyboard.type('sound CREW')
  await page.keyboard.press('Enter')
  await expect(dialog.getByText('A team with this name already exists.')).toBeVisible()
  await dialog.getByLabel('Name').fill(team)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: team })).toBeVisible()
  await expect(page.getByText('Nobody in this team yet')).toBeVisible()

  await page.getByRole('button', { name: 'Add people' }).click()
  await expect(dialog.getByText('Igor Ristov')).toHaveCount(0) // limited to teams: only an owner changes his
  await dialog.getByRole('checkbox', { name }).check()
  await dialog.getByRole('button', { name: 'Add 1 person' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('checkbox', { name: `Leader: ${name}` }).click()
  await expect(page.getByText(`${name} now leads this team`)).toBeVisible()
  await expect(page.getByText('Cannot sign in yet, so cannot plan.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Invite them first.' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('checkbox', { name: `Leader: ${name}` })).toBeChecked()
  await page.getByRole('button', { name: `Remove ${name} from this team` }).click()
  await expect(dialog.getByText(`${name} then no longer leads this team.`)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('checkbox', { name: `Leader: ${name}` })).toBeChecked()

  await page.goto('/people')
  await page.getByLabel('Team', { exact: true }).selectOption(team)
  await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'Ana Ilievska' })).toHaveCount(0)
  await page.getByRole('main').getByRole('link', { name }).click()
  await expect(page.getByText(`Leads ${team}`)).toBeVisible()
  await page.goBack()
  await expect(page.getByLabel('Team', { exact: true }).locator('option:checked')).toHaveText(team)

  await page.goto('/people/teams')
  await page.getByRole('link', { name: team }).click()
  await page.getByRole('button', { name: 'Delete team' }).click()
  await expect(dialog.getByText('Its one person stays')).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete team' }).click()
  await expect(page).toHaveURL(/\/people\/teams$/)
  await expect(page.getByRole('link', { name: team })).toHaveCount(0)
})

test('a team chosen the moment the page starts counts', async ({ page }) => {
  await signInAs(page, 'manager')
  // Sooner than anyone can click: as soon as the field listens, which is before Next.js follows the address.
  await page.addInitScript(`(function choose() {
    const field = document.querySelector('main select')
    if (!field || !Object.keys(field).some((key) => key.startsWith('__reactProps'))) return setTimeout(choose)
    field.value = [...field.options].find((one) => one.text === 'Drivers').value
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  for (let i = 0; i < 10; i++) {
    await page.goto('/people')
    await expect(page).toHaveURL(/\?team=/)
    await expect(page.getByRole('main').getByRole('link', { name: 'Ana Ilievska' })).toHaveCount(0)
    await expect(page.getByLabel('Team', { exact: true }).locator('option:checked')).toHaveText('Drivers')
    await expect(page.getByRole('link', { name: 'Goran Trajkov' })).toBeVisible()
  }
})

test('a manager limited to a team sees only its people, and adds new ones to it', async ({ page }) => {
  const name = `Vozac ${unique()}`
  await signInAs(page, 'limited')
  await page.goto('/people')
  await expect(page.getByRole('link', { name: 'Goran Trajkov' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ana Ilievska' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'People and teams' })).toHaveCount(0)
  await page.goto('/people/teams')
  await expect(page).toHaveURL(/\/people$/)

  await page.goto('/people/new')
  await expect(page.getByRole('checkbox', { name: 'Drivers' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Sound crew' })).toHaveCount(0)
  await page.getByRole('checkbox', { name: 'Drivers' }).uncheck()
  await page.getByLabel('Full name').fill(name)
  await page.getByRole('button', { name: 'Add person' }).click()
  await expect(page.getByText('Choose at least one team.')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Drivers' }).check()
  await page.getByRole('button', { name: 'Add person' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Deactivate' })).toHaveCount(0)
})

test('an owner limits a manager, and the form asks for a team', async ({ page }) => {
  const name = `Mance ${unique()}`
  await signInAs(page, 'owner')
  await page.goto('/people/new')
  await page.getByLabel('Full name').fill(name)
  await expect(page.getByLabel('What they see')).toHaveCount(0)
  await page.getByLabel('Role').selectOption('Manager')
  await page.getByLabel('What they see').selectOption('Only their teams')
  await page.getByRole('button', { name: 'Add person' }).click()
  await expect(page.getByText('Choose at least one team.')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Lighting' }).check()
  await page.getByRole('button', { name: 'Add person' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await expect(page.getByText('Sees only the events and people of these teams.')).toBeVisible()
})
