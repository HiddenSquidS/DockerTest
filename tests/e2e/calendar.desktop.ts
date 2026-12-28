import { expect, test } from '@playwright/test'
import { crewData, crewSection } from './crew-data'
import { atGoogle, googleAccount } from './google-visit'
import { accept, addPerson, invitationLink, query, unique } from './people'
import { signInAs } from './sign-in'

// No worker runs here. What it stores is written straight to the database; tests/integration/calendar.test.ts tests the worker itself.

test('own calendar: connect, show when busy, connect again, disconnect', async ({ page, browser }) => {
  await signInAs(page, 'owner')
  const tag = unique()
  await addPerson(page, { name: `Cora ${tag}`, email: `cora-${tag}@example.com` })
  const cora = await accept(browser, await invitationLink(page))
  const account = googleAccount({ email: `cora-${tag}@gmail.com` })
  const stored = (values: string) => query(`update calendar_connections set ${values} where google_email = $1`, [account.email])
  const panel = cora.locator('#calendar')

  await atGoogle(cora, account, { scopes: ['openid', 'email'] }) // does not tick the box
  await cora.goto('/profile')
  await panel.getByRole('link', { name: 'Connect calendar' }).click()
  await expect(cora.getByRole('alert').first()).toBeVisible()
  await expect(panel.getByRole('link', { name: 'Connect calendar' })).toBeVisible()

  await atGoogle(cora, account)
  await panel.getByRole('link', { name: 'Connect calendar' }).click()
  await expect(cora.getByText('Your Google Calendar is connected.')).toBeVisible()
  await expect(panel.getByText(`of ${account.email}`)).toBeVisible()
  await expect(panel.getByText('appears there within a few minutes')).toBeVisible()
  await stored(`synced_at = now()`)
  await cora.reload()
  await expect(panel.getByText('Last update sent')).toBeVisible()
  await stored(`attempts = 2, last_error = 'google_http_503'`)
  await cora.reload()
  await expect(panel.getByText('The app keeps trying')).toBeVisible()

  await panel.getByRole('link', { name: 'Show planners when I am busy' }).click()
  await expect(cora.getByText('Planners now see when you are busy.')).toBeVisible()
  await panel.getByRole('button', { name: 'Stop showing it' }).click()
  await expect(cora.getByText('Planners no longer see when you are busy').first()).toBeVisible()
  await expect(panel.getByRole('link', { name: 'Show planners when I am busy' })).toBeVisible()

  await stored(`refused_at = now(), last_error = 'google_invalid_grant'`)
  await cora.goto('/me')
  await expect(cora.getByText('Your Google Calendar is no longer updated')).toBeVisible()
  await cora.getByRole('link', { name: 'Connect it again' }).click()
  await expect(cora).toHaveURL(/\/profile#calendar$/)
  await panel.getByRole('link', { name: 'Connect again' }).click()
  await expect(cora.getByText('Your Google Calendar is connected.')).toBeVisible()
  await expect(panel.getByText('The calendar is no longer updated')).toHaveCount(0)

  await panel.getByRole('button', { name: 'Disconnect calendar' }).click()
  const dialog = cora.getByRole('dialog')
  await expect(dialog.getByText('Past ones stay')).toBeVisible()
  await dialog.getByRole('button', { name: 'Disconnect calendar' }).click()
  await expect(panel.getByRole('link', { name: 'Connect calendar' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await cora.context().close()
})

test('company calendar: for owners in the settings', async ({ page, browser }) => {
  await signInAs(page, 'owner')
  await page.goto('/settings')
  const panel = page.locator('#calendar')
  const account = googleAccount()
  await atGoogle(page, account)
  await panel.getByRole('link', { name: 'Connect calendar' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByText('The company calendar is connected.')).toBeVisible()
  await expect(panel.getByText(account.email)).toBeVisible()
  await expect(panel.getByText('Settings and sharing')).toBeVisible()
  await panel.getByRole('button', { name: 'Disconnect calendar' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect calendar' }).click()
  await expect(panel.getByRole('link', { name: 'Connect calendar' })).toBeVisible()

  const manager = await (await browser.newContext()).newPage()
  await signInAs(manager, 'manager')
  await manager.goto('/settings')
  await expect(manager.locator('#calendar')).toHaveCount(0)
  await manager.context().close()
})

test('planning: when someone is busy in their own calendar, and whose could not be checked', async ({ page, browser }) => {
  const data = await crewData()
  const event = await data.event('Own calendars', 170)
  await data.shift(event, 'Show', 1, 4) // 19:00 to 22:00
  const { rows: [times] } = await data.query(`select starts_at from events where id = $1`, [event.id])
  const at = (hours: number) => new Date((times as { starts_at: Date }).starts_at.getTime() + hours * 3_600_000).toISOString()
  await signInAs(page, 'owner')
  const names = { busy: `Berta ${data.tag}`, lost: `Lola ${data.tag}` }
  for (const [kind, name] of Object.entries(names)) {
    await addPerson(page, { name, email: `${kind}-${data.tag}@example.com` })
    const them = await accept(browser, await invitationLink(page))
    await atGoogle(them, googleAccount({ email: `${kind}-${data.tag}@gmail.com` }), { busy: [{ start: at(2), end: at(3.5) }, { start: at(-9), end: at(-8) }] })
    await them.goto('/profile')
    await them.getByRole('link', { name: 'Connect calendar' }).click()
    await them.getByRole('link', { name: 'Show planners when I am busy' }).click()
    await expect(them.getByText('Planners now see when you are busy.')).toBeVisible()
    await them.context().close()
  }
  await query(`update calendar_connections set refused_at = now() where google_email = $1`, [`lost-${data.tag}@gmail.com`])

  await page.goto(`/events/${event.id}`)
  await crewSection(page).getByRole('button', { name: 'Add people to Show' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('searchbox').fill(data.tag)
  await expect(dialog.getByText('Busy 20:00–21:30 in their own calendar')).toHaveCount(1)
  await expect(dialog.getByText(`The own calendar of ${names.lost} could not be checked.`)).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/busy-desktop.png` })
  // Only a hint: nothing to confirm
  await dialog.getByRole('checkbox', { name: names.busy }).check()
  await dialog.getByRole('button', { name: 'Add 1 person' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(crewSection(page).getByText(names.busy)).toBeVisible()
  await data.close()
})
