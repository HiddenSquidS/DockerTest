import { expect, test } from 'vitest'
import { nextPath } from './next-path'

test('pages of this site, with what stands behind the question mark', () => {
  for (const path of ['/', '/me', '/me/events/1?gone=1', '/events?view=month&q=%D0%A1']) expect(nextPath(path)).toBe(path)
})

test('another site, however it is written, becomes the start page; so does anything that is not an address', () => {
  const evil = ['//evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example', '/\n/evil.example', '\t//evil.example', '/.//evil.example', '/x/..//evil.example', 'https://evil.example/me', 'javascript:alert(1)', 'blob:http://this.site/x', 'data:text/html,x']
  for (const path of [...evil, 'http://', undefined, null, ['/me']]) expect(nextPath(path)).toBe('/')
})
