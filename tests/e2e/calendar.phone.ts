import { expect, test } from '@playwright/test'
import { expectNoSidewaysScroll } from './crew-data'
import { atGoogle, googleAccount } from './google-visit'
import { makeWorld } from './me-world'
import { query } from './people'
import { signInAs } from './sign-in'

test('the calendar panel on a small phone: big enough to tap, nothing sticks out', async ({ page }) => {
  const world = makeWorld()
  await signInAs(page, world.kim)
  const account = googleAccount({ email: `a-rather-long-address-that-has-to-wrap-somewhere.${Date.now()}@gmail.com` })
  await atGoogle(page, account)
  await page.goto('/profile')
  const panel = page.locator('#calendar')
  const check = async (name: string) => {
    for (const control of await panel.locator('a, button').all()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expectNoSidewaysScroll(page)
    if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
  }
  await check('phone-off')
  await panel.getByRole('link', { name: 'Connect calendar' }).tap()
  await expect(panel.getByText(account.email)).toBeVisible()
  await check('phone-on')
  await query(`update calendar_connections set refused_at = now() where google_email = $1`, [account.email])
  await page.reload()
  await expect(panel.getByRole('link', { name: 'Connect again' })).toBeVisible()
  await check('phone-refused')
  await page.goto('/me')
  await expect(page.getByRole('link', { name: 'Connect it again' })).toBeVisible()
  await expectNoSidewaysScroll(page)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-me.png` })
})
