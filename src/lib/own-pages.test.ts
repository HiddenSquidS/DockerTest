import { globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('every route handler that uses the login cookie refuses pages of other addresses', () => {
  const withoutLogin = ['health', 'health/messages', 'serwist/[path]', 'api/sms/report']
  // The login library's, see tests/e2e/origin.desktop.ts; and the way back from Google, which checks a sealed cookie, see google.test.ts
  const ownCheck = ['api/auth/[...all]', 'api/google/callback']
  const routes = globSync('src/app/**/route.ts').map((file) => file.slice('src/app/'.length, -'/route.ts'.length))
  expect(routes).toEqual(expect.arrayContaining([...withoutLogin, ...ownCheck]))
  for (const route of routes) {
    if ([...withoutLogin, ...ownCheck].includes(route)) continue
    // Every export, so that one written in another way is noticed too
    const exported = readFileSync(`src/app/${route}/route.ts`, 'utf8').match(/^export .*$/gm)
    for (const line of exported!) expect(`${route}: ${line}`).toMatch(/: export const [A-Z]+ = (forOwnPages|handler)\(/) // handler: in api/push, wraps too
  }
})
