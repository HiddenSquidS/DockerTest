import type { Page } from '@playwright/test'
import { leaveGoogle, visitGoogle, type FakePerson, type Visit } from '../fake-google'

const script = (address: string) => ({ status: 200, contentType: 'text/html', body: `<title>On the way</title><script>location.href = ${JSON.stringify(address)}</script>` })

/**
 * What happens at accounts.google.com in this browser from now on: `person` agrees, or presses Cancel (null).
 * Playwright does not see where a redirect leads. So the redirect of our server to Google becomes a page that goes
 * there itself. The way back is then as in life: a link from Google's site to ours.
 */
export async function atGoogle(page: Page, person: FakePerson | null, visit?: Visit) {
  const context = page.context()
  await context.unroute('**/api/google/start?*')
  await context.unroute('https://accounts.google.com/**')
  await context.route('**/api/google/start?*', async (route) => {
    const answer = await route.fetch({ maxRedirects: 0 }) // keeps the cookie, like the browser
    const address = answer.headers().location ?? ''
    await route.fulfill(address.startsWith('https://accounts.google.com/') ? script(address) : { response: answer })
  })
  await context.route('https://accounts.google.com/**', (route) => route.fulfill(script(person ? visitGoogle(route.request().url(), person, visit) : leaveGoogle(route.request().url()))))
}

let count = 0
/** A new Google account, at gmail.com unless another address is given */
export const googleAccount = (over: Partial<FakePerson> = {}): FakePerson => {
  const sub = `${Date.now()}${process.pid}${++count}`
  return { sub, email: `someone-${sub}@gmail.com`, ...over }
}
