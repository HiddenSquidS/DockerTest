import { expect, test } from '@playwright/test'
import { accept, addPerson, invitationLink, password, query, unique } from './people'
import { signInAs } from './sign-in'

test('add a person, invite them, and they sign in; then deactivate them', async ({ page, browser }) => {
  const id = unique()
  const [name, email] = [`Vesna ${id}`, `vesna-${id}@example.com`]
  await signInAs(page, 'manager')

  await page.goto('/people/new')
  await expect(page.getByLabel('Role')).toHaveCount(0) // a manager adds employees only
  await page.getByRole('button', { name: 'Add person' }).click()
  await expect(page.getByText('Enter a name.')).toBeVisible()
  await page.getByLabel('Full name').fill(name)
  await page.getByLabel('Phone').fill('12')
  await page.getByLabel('Email').fill('not an address')
  await page.getByRole('button', { name: 'Add person' }).click()
  await expect(page.getByText('This is not a valid phone number')).toBeVisible()
  await expect(page.getByText('Enter an email address like')).toBeVisible()
  await addPerson(page, { name, email, phone: '070 123 456' })
  await expect(page.getByRole('link', { name: '+389 70 123 456' })).toBeVisible()

  // The test server has no mail server: the manager is told and gets the link instead.
  await page.getByRole('button', { name: 'Send invitation' }).click()
  await expect(page.getByText('The email could not be sent')).toBeVisible()
  const first = await page.getByLabel('Invitation link').inputValue()
  const link = await invitationLink(page)

  const old = await (await browser.newContext()).newPage()
  await old.goto(first)
  await expect(old.getByRole('heading', { name: 'This invitation no longer works' })).toBeVisible()
  const theirs = await accept(browser, link)
  await expect(theirs.getByRole('heading', { level: 1, name: 'My shifts' })).toBeVisible()

  // A shift on an event that is still a plan, so that there is something to decline.
  const event = `Plan ${id}`
  await query(
    `with p as (select id, company_id from employees where email = $1),
          e as (insert into events (company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at)
                select company_id, $2, 'Test hall', 'Europe/Skopje', t, t + interval '4 hours', t, t + interval '4 hours' from p, (select date_trunc('hour', now() + interval '300 days') as t) x returning *),
          s as (insert into event_shifts (company_id, event_id, name, starts_at, ends_at) select company_id, id, 'Load-in', starts_at, ends_at from e returning *)
     insert into shift_assignments (company_id, event_id, shift_id, employee_id) select s.company_id, s.event_id, s.id, p.id from s, p`,
    [email, event],
  )
  await page.reload()
  await expect(page.getByText(`Signs in with ${email}`)).toBeVisible()
  await page.getByRole('button', { name: 'Deactivate' }).click()
  const dialog = page.getByRole('dialog', { name: `Deactivate ${name}?` })
  await expect(dialog.getByText('This shift will be declined for them')).toBeVisible()
  await expect(dialog.getByRole('link', { name: event })).toBeVisible()
  await expect(dialog.getByText('tell them yourself')).toHaveCount(0) // nobody has heard of the plan
  await dialog.getByRole('button', { name: 'Go back' }).click()

  await query(`update events set status = 'confirmed' where name = $1`, [event])
  await page.reload()
  await page.getByRole('button', { name: 'Deactivate' }).click()
  await expect(dialog.getByText('tell them yourself')).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Call +389 70 123 456' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Deactivate' }).click()
  await expect(page.getByText(`${name} is inactive`)).toBeVisible()
  await expect(page.getByText('Declined', { exact: true })).toBeVisible()

  await theirs.reload()
  await expect(theirs).toHaveURL(/sign-in/)
  await theirs.getByLabel('Email').fill(email)
  await theirs.getByLabel('Password').fill(password)
  await theirs.getByRole('button', { name: 'Sign in' }).click()
  await expect(theirs.getByText('This login no longer has access')).toBeVisible()

  await page.goto('/people')
  await page.getByLabel('Search by name').fill(id)
  await expect(page.getByText(`Nobody matches “${id}”`)).toBeVisible()
  await page.getByLabel(/^Show inactive/).click() // not check(): the tick follows the address, a moment later
  await expect(page.getByLabel(/^Show inactive/)).toBeChecked()
  await page.getByRole('link', { name }).click()
  await page.getByRole('button', { name: 'Reactivate' }).click()
  await expect(page.getByRole('button', { name: 'Deactivate' })).toBeVisible()
  await page.goBack()
  await expect(page.getByLabel('Search by name')).toHaveValue(id)
})

test('people one after the other, without leaving the form', async ({ page }) => {
  const id = unique()
  await signInAs(page, 'owner')
  await page.goto('/people/new')
  await page.getByLabel('Role').selectOption('Manager')
  await page.getByLabel('Full name').fill(`Ivana ${id}`)
  await page.getByRole('button', { name: 'Add and enter another' }).click()
  await expect(page.getByText(`Ivana ${id} added`)).toBeVisible()
  await expect(page.getByLabel('Full name')).toBeFocused()
  await expect(page.getByLabel('Full name')).toHaveValue('')
  await expect(page.getByLabel('Role')).toHaveValue('manager')
  await page.keyboard.type(`Jana ${id}`)
  await page.getByRole('button', { name: 'Add person' }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Jana ${id}` })).toBeVisible()
})

test('only an owner changes managers, roles and settings', async ({ page, browser }) => {
  const name = `Dejan ${unique()}`
  await signInAs(page, 'owner')
  await addPerson(page, { name })
  await expect(page.getByText('Add an email address to invite them')).toBeVisible()
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByLabel('Role').selectOption('Manager')
  await page.getByLabel('Email').fill('not an address')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Enter an email address like')).toBeVisible()
  await page.getByLabel('Email').fill('')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Manager', { exact: true })).toBeVisible()

  // Again at once, from what was just saved; then from a page that has been open since before that.
  const older = await page.context().newPage()
  await older.goto(page.url())
  await older.getByRole('button', { name: 'Edit' }).click()
  for (const phone of ['070 400 400', '070 500 500']) {
    await page.getByRole('button', { name: 'Edit' }).click()
    await page.getByLabel('Phone').fill(phone)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await expect(page.getByRole('link', { name: '+389 70 500 500' })).toBeVisible()
  await older.getByLabel('Notes').fill('Has a van')
  await older.getByRole('button', { name: 'Save changes' }).click()
  await expect(older.getByText('Someone else changed this in the meantime')).toBeVisible()
  await expect(older.getByLabel('Notes')).toHaveValue('Has a van')
  await older.close()

  const manager = await (await browser.newContext()).newPage()
  await signInAs(manager, 'manager')
  await manager.goto(page.url())
  await expect(manager.getByText('Only an owner can change managers and owners.')).toBeVisible()
  await expect(manager.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await manager.goto('/settings')
  await expect(manager.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()

  await page.goto('/settings')
  const hours = page.getByLabel('Also send an SMS when someone is asked')
  await expect(hours).toHaveValue('48')
  await hours.fill('')
  const [phone, preparation] = [page.getByLabel('Phone number for crew'), page.getByLabel('Preparation time in minutes')]
  const before = [await phone.inputValue(), await preparation.inputValue()]
  await phone.fill('12')
  await preparation.fill('10081')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Enter 0 to 720 hours (30 days).')).toBeVisible()
  await expect(page.getByText('Enter 0 to 10080 minutes (7 days).')).toBeVisible()
  await expect(page.getByText('This is not a valid phone number')).toBeVisible()
  await hours.fill('48') // everyone shares this company: save it as it was
  await phone.fill(before[0]!)
  await preparation.fill(before[1]!)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Changes saved')).toBeVisible()
  const saved = page.waitForResponse('**/api/actions/settings/saveSettings') // twice in a row: the second starts from what the first one saved
  await page.getByRole('button', { name: 'Save changes' }).click()
  expect(await (await saved).json()).toMatchObject({ ok: true })
})

test('a forgotten password: the page never tells who has a login, and the link works once', async ({ page, browser }) => {
  const id = unique()
  const email = `mila-${id}@example.com`
  await signInAs(page, 'owner')
  await addPerson(page, { name: `Mila ${id}`, email })
  const theirs = await accept(browser, await invitationLink(page))

  const visitor = await (await browser.newContext()).newPage()
  for (const address of [`nobody-${id}@example.com`, email]) {
    await visitor.goto('/sign-in')
    await visitor.getByRole('link', { name: 'Forgot your password?' }).click()
    await expect(visitor.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible() // sign-in has a field Email too
    await visitor.getByLabel('Email').fill(address)
    await visitor.getByRole('button', { name: 'Send link' }).click()
    await expect(visitor.getByText(`If ${address} has a login here, a link is on its way.`)).toBeVisible()
  }
  const [row] = await query<{ token: string }>(`select replace(v.identifier, 'reset-password:', '') as token from auth.verifications v join auth.users u on u.id = v.value where u.email = $1`, [email])
  await visitor.goto(`/reset-password?token=${row!.token}`)
  await visitor.getByLabel('New password').fill('too short')
  await visitor.getByRole('button', { name: 'Save new password' }).click()
  await expect(visitor.getByText('Use at least 12 characters.')).toBeVisible()
  await visitor.getByLabel('New password').fill('another good password')
  await visitor.getByRole('button', { name: 'Show' }).click()
  await expect(visitor.getByLabel('New password')).toHaveAttribute('type', 'text')
  await visitor.getByRole('button', { name: 'Save new password' }).click()
  await expect(visitor.getByRole('heading', { name: 'Your new password is saved' })).toBeVisible()
  await theirs.reload()
  await expect(theirs).toHaveURL(/sign-in/)

  await visitor.getByRole('link', { name: 'Go to sign in' }).click()
  await visitor.getByLabel('Email').fill(email)
  await visitor.getByLabel('Password').fill('another good password')
  await visitor.getByRole('button', { name: 'Sign in' }).click()
  await expect(visitor).toHaveURL(/\/me$/)

  await visitor.goto(`/reset-password?token=${row!.token}`) // says so before anything is typed
  await expect(visitor.getByRole('heading', { name: 'This link no longer works' })).toBeVisible()
  await expect(visitor.getByText('If you have just saved a new password, sign in with it.')).toBeVisible() // the answer to the first try can get lost
})
