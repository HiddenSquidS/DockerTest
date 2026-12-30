import { globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { DbError } from '@/db/errors'
import texts from '#messages/en/errors.json'
import { errorCodes, isMissing, toAppError } from './errors'

test('every reason has a text, and every text a reason', () => {
  expect(Object.keys(texts).sort()).toEqual([...errorCodes].sort())
  for (const [code, text] of Object.entries(texts)) expect(text, code).toMatch(/\S.*[.?]$/)
})

test('every reason that the code names is one of them', () => {
  // These have codes of their own: what became of a message, and the login library's answers, and the log's.
  const files = globSync('src/**/*.{ts,tsx}').filter((file) => !/\.test\.ts$|^src\/(channels\/|worker\/|google\/|lib\/log)/.test(file))
  const named = files.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/\bAppError\(([^),]*)|\b(?:error|code): ([^,}\n]*)/g)].flatMap(([, thrown, answered]) =>
      [...(thrown ?? answered)!.matchAll(/(?<![!=]== )'([a-z]+(?:_[a-z]+)*)'/g)].map(([, code]) => ({ file, code: code! })),
    ),
  )
  expect(new Set(named.map((n) => n.code)).size).toBeGreaterThan(50) // the pattern still finds them
  expect(named.filter(({ code }) => !(code in texts))).toEqual([])
})

test('what the database cannot hold is wrong input, not a fault of the app', () => {
  for (const code of ['22021', '22007', '22008', '22P05']) expect(toAppError(new DbError(code)).code).toBe('invalid')
})

test('an address with something that can be no id leads to "Page not found", a broken database does not', () => {
  for (const code of ['22P02', '22021']) expect(isMissing(new DbError(code))).toBe(true)
  expect(isMissing(new DbError('ECONNREFUSED'))).toBe(false)
})
