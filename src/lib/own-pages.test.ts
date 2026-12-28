import { globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('every route handler that uses the login cookie refuses pages of other addresses', () => {
  const withoutLogin = ['health', 'health/messages', 'serwist/[path]', 'api/sms/report']
  const ownCheck = ['api/auth/[...all]'] // the login library's, see tests/e2e/origin.desktop.ts
  const routes = globSync('src/app/**/route.ts').map((file) => file.slice('src/app/'.length, -'/route.ts'.length))
  expect(routes).toEqual(expect.arrayContaining([...withoutLogin, ...ownCheck]))
  for (const route of routes) {
    if ([...withoutLogin, ...ownCheck].includes(route)) continue
    const handlers = readFileSync(`src/app/${route}/route.ts`, 'utf8').matchAll(/^export (?:const|async function) (GET|POST|PUT|PATCH|DELETE)\b.*$/gm)
    for (const [line] of handlers) expect(`${route}: ${line}`).toMatch(/= (forOwnPages|handler)\(/)
  }
})
