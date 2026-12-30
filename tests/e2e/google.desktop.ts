import { expect, test } from '@playwright/test'
import { atGoogle, googleAccount } from './google-visit'
import { accept, addPerson, invitationLink, password, query, unique } from './people'
import { signInAs } from './sign-in'

test('connect Google in the profile, sign in with it, disconnect it', async ({ page, browser }) => {
  await signInAs(page, 'owner')
  const tag = unique()
  await addPerson(page, { name: `Gina ${tag}`, email: `gina-${tag}@example.com` })
  const gina = await accept(browser, await invitationLink(page))
  const account = googleAccount({ email: `private-${tag}@elsewhere.example` })

  await atGoogle(gina, null)
  await gina.goto('/profile')
  await gina.getByRole('link', { name: 'Connect Google' }).click()
  await expect(gina.getByText('Nothing was changed, because you did not finish at Google')).toBeVisible()
  await atGoogle(gina, account)
  await gina.getByRole('link', { name: 'Connect Google' }).click()
  await expect(gina.getByText('Google is connected. From now on')).toBeVisible()
  await expect(gina).toHaveURL(/\/profile$/) // said once: a reload does not repeat it
  await gina.reload()
  await expect(gina.getByRole('button', { name: 'Disconnect' })).toBeVisible()
  await expect(gina.getByText('Google is connected. From now on')).toHaveCount(0)
  await expect(gina.getByText('A new password also disconnects Google')).toBeVisible()

  const other = await (await browser.newContext()).newPage()
  await atGoogle(other, account)
  await other.goto('/me?from=mail')
  await other.getByRole('link', { name: 'Sign in with Google' }).click()
  await expect(other).toHaveURL(/\/me\?from=mail$/)
  await expect(other.getByRole('heading', { level: 1, name: 'My shifts' })).toBeVisible()

  await gina.getByRole('button', { name: 'Disconnect' }).click()
  await expect(gina.getByText('You now sign in with your password only. All other devices are signed out')).toBeVisible()
  await expect(gina.getByRole('link', { name: 'Connect Google' })).toBeVisible()
  await expect(gina.getByText('A new password also disconnects Google')).toHaveCount(0)
  await other.goto('/me')
  await expect(other).toHaveURL(/\/sign-in\?next=%2Fme$/)
  await other.goto('/sign-in')
  await other.getByRole('link', { name: 'Sign in with Google' }).click()
  await expect(other.getByRole('alert').filter({ hasText: 'Nobody here has connected this Google account' })).toBeVisible()
  await expect(other).toHaveURL(/\/sign-in$/)
  await other.context().close()
  await gina.context().close()
})

test('two tabs at Google at once; another account and a new password say what they end', async ({ page, browser }) => {
  await signInAs(page, 'owner')
  const tag = unique()
  await addPerson(page, { name: `Gordan ${tag}`, email: `gordan-${tag}@example.com` })
  const first = await accept(browser, await invitationLink(page))
  const second = await first.context().newPage()
  await atGoogle(first, googleAccount())
  // Both have left for Google before either is back.
  let leave = () => {}
  const both = new Promise<void>((done) => (leave = done))
  let gone = 0
  await first.context().route('https://accounts.google.com/**', async (route) => {
    if (++gone === 2) leave()
    await both
    await route.fallback()
  })
  await first.goto('/profile')
  await second.goto('/profile')
  // Together: a click can wait until its page has arrived at Google, and there each waits for the other.
  await Promise.all([first.getByRole('link', { name: 'Connect Google' }).click(), second.getByRole('link', { name: 'Connect calendar' }).click()])
  await expect(first.getByText('Google is connected. From now on')).toBeVisible()
  await expect(second.getByText('Your Google Calendar is connected')).toBeVisible()
  expect((await first.context().cookies()).filter((c) => c.name.includes('google'))).toEqual([])
  await second.close()

  await atGoogle(first, googleAccount())
  await first.goto('/profile')
  await first.getByRole('link', { name: 'Use another account' }).last().click()
  await expect(first.getByText('instead of the one before. All other devices are signed out')).toBeVisible()

  await first.getByLabel('Current password').fill(password)
  await first.getByLabel('New password').fill('another four words here')
  await first.getByRole('button', { name: 'Change password' }).click()
  await expect(first.getByText('All other devices are signed out, and Google is disconnected')).toBeVisible()
  await expect(first.getByRole('link', { name: 'Connect Google' })).toBeVisible()
  await first.context().close()
})

test('accept an invitation with Google, then set a first password', async ({ page, browser }) => {
  await signInAs(page, 'owner')
  const tag = unique()
  const email = `greta.konstantinovska.dimitrievska-${tag}@example.com`
  await addPerson(page, { name: `Greta ${tag}`, email })
  const link = await invitationLink(page)
  const greta = await (await browser.newContext()).newPage()
  const account = googleAccount()
  await atGoogle(greta, account)
  await greta.goto(link)
  await greta.getByRole('link', { name: 'Continue with Google' }).click()
  await expect(greta).toHaveURL(/\/me$/)

  await greta.goto('/profile')
  await expect(greta.getByText('This is your only way to sign in')).toBeVisible()
  await expect(greta.getByRole('button', { name: 'Disconnect' })).toHaveCount(0)
  await expect(greta.getByLabel('Current password')).toHaveCount(0)
  await greta.getByRole('button', { name: 'Send link' }).click()
  await expect(greta.getByText(`A link is on its way to ${email}`)).toBeVisible()
  await greta.setViewportSize({ width: 360, height: 740 }) // a long address does not make the page wider than a phone
  expect(await greta.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const [found] = await query<{ token: string }>(`select replace(v.identifier, 'reset-password:', '') as token from auth.verifications v join auth.users u on u.id = v.value where u.email = $1`, [email])
  await greta.goto(`/reset-password?token=${found!.token}`)
  await greta.getByLabel('New password').fill(password)
  await greta.getByRole('button', { name: 'Save new password' }).click()
  await greta.getByRole('link', { name: 'Go to sign in' }).click()
  await greta.getByLabel('Email').fill(email)
  await greta.getByLabel('Password').fill(password)
  await greta.getByRole('button', { name: 'Sign in' }).click()
  await expect(greta).toHaveURL(/\/me$/)
  await greta.goto('/profile')
  await expect(greta.getByLabel('Current password')).toBeVisible()
  await expect(greta.getByRole('button', { name: 'Disconnect' })).toBeVisible()

  await greta.context().clearCookies()
  await greta.goto(link)
  await expect(greta.getByText('If you have already accepted it with Google')).toBeVisible()
  await greta.context().close()
})
