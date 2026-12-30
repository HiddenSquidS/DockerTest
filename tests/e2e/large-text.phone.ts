import { expect, test, type Page } from '@playwright/test'
import { crewData } from './crew-data'
import { gearData } from './gear-data'
import { signInAs } from './sign-in'

// Letters of twice the size on a phone of 360 px (NFR-9): nothing has to be scrolled sideways, and the menu is all there.
async function expectFits(page: Page, address: string) {
  await page.goto(address)
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' })
  await expect(page.locator('main h1').first(), address).toBeVisible()
  const wide = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const cut = [...document.querySelectorAll('nav a, main button, main a')].filter((e) => !e.closest('.sr-only') && e.getClientRects().length && (e.getBoundingClientRect().right > width + 1 || e.getBoundingClientRect().left < -1))
    return { by: document.documentElement.scrollWidth - width, cut: cut.map((e) => e.textContent) }
  })
  expect(wide, address).toEqual({ by: 0, cut: [] })
}
const firstOf = async (page: Page, list: string, pattern: RegExp) => {
  await page.goto(list)
  const addresses = await page.locator('main a').evaluateAll((all) => all.map((a) => a.getAttribute('href')!))
  return addresses.find((address) => pattern.test(address))!
}
const ID = '[0-9a-f-]{36}$'

test('large letters fit on the pages of a manager', async ({ page }) => {
  await signInAs(page, 'owner')
  const event = await firstOf(page, '/events?q=Jazz', new RegExp(`^/events/${ID}`))
  const [item, person, team] = [await firstOf(page, '/inventory', new RegExp(`^/inventory/${ID}`)), await firstOf(page, '/people', new RegExp(`^/people/${ID}`)), await firstOf(page, '/people/teams', new RegExp(`^/people/teams/${ID}`))]
  for (const address of ['/', '/events', '/events?view=month', '/events/new', event, `${event}/edit`, `${event}/move`, '/inventory', '/inventory/new', item, '/people', '/people/new', person, '/people/teams', team, '/settings'])
    await expectFits(page, address)
})

test('large letters fit on the pages of the crew', async ({ page }) => {
  await signInAs(page, 'ana')
  const [mine, led] = [await firstOf(page, '/me', new RegExp(`^/me/events/${ID}`)), await firstOf(page, '/team', new RegExp(`^/team/events/${ID}`))]
  for (const address of ['/me', '/profile', mine, '/team', led]) await expectFits(page, address)
})

test('with large letters the gear of an event can be read, and nothing in its windows is covered or cut off', async ({ page }) => {
  const data = await gearData()
  const [amp, cable] = [await data.units('Guitar amplifier', 'GA', 1), await data.pieces('Cable', 20)]
  const event = await data.event('Large letters', 'tentative', 910, 914)
  await data.book(event, amp.units[0]!)
  await data.query("insert into event_bulk_items (company_id, event_id, item_id, quantity) values (current_setting('app.company_id')::uuid, $1, $2, 5)", [event, cable.item])
  const crew = await crewData()
  const person = await crew.person('Large')
  await crew.shift({ id: event }, 'Build', 0, 2, [person])
  await crew.close()
  await data.close()
  await signInAs(page, 'owner')
  for (const size of ['125%', '200%']) {
    await page.goto(`/events/${event}`)
    await page.addStyleTag({ content: `html { font-size: ${size} !important }` })
    const letter = (Number.parseInt(size) / 100) * 16
    const name = page.getByRole('region', { name: 'Gear', exact: true }).getByRole('heading', { name: amp.name })
    expect((await name.boundingBox())!.width, size).toBeGreaterThan(6 * letter)
    const [label, change] = [(await page.getByText(amp.label(1), { exact: true }).boundingBox())!, (await page.getByRole('button', { name: `Change ${amp.name}` }).boundingBox())!]
    expect(change.y >= label.y + label.height || change.x >= label.x + label.width, size).toBe(true)
    for (const button of [`Change ${cable.name}`, `Change ${person.name} on Build`]) {
      await page.getByRole('button', { name: button }).click()
      const wrong = await page.getByRole('dialog').evaluate((dialog) => {
        const box = (element: Element) => element.getBoundingClientRect()
        const parts = [...dialog.querySelectorAll('input, button, a')].filter((part) => part.getClientRects().length)
        const cut = parts.filter((part) => box(part).right > box(dialog).right || box(part).left < box(dialog).left)
        const covered = parts.filter((part) => parts.some((other) => other !== part && box(part).left < box(other).right - 1 && box(other).left < box(part).right - 1 && box(part).top < box(other).bottom - 1 && box(other).top < box(part).bottom - 1))
        return [...cut, ...covered].map((part) => part.getAttribute('aria-label') ?? (part.textContent || part.tagName))
      })
      expect(wrong, `${button} ${size}`).toEqual([])
      await page.keyboard.press('Escape')
    }
  }
})
