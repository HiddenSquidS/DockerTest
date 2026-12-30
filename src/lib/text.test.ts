import { expect, test } from 'vitest'
import { cleanText, readProblem, text } from './text'

test('what cannot be seen is no text', () => {
  for (const nothing of ['', '   ', '\u200B', '\u200B \u2060', '\u00AD', '\u3164', '\u2800', '\0', '\u202E', '\n\t']) expect(cleanText(nothing)).toBe('')
})
test('everything that can be seen stays as it was typed', () => {
  for (const kept of ['Ѓорѓи Ќосев', 'Çelik “A” & <b>', '👨‍👩‍👧 crew', 'a\nb\tc', '1', '-', 'नमस्ते']) expect(cleanText(`  ${kept} `)).toBe(kept)
  expect(cleanText('a\0b\u0007c')).toBe('abc')
})
test('a mistake in a schema carries its limit', () => {
  const name = text(5).min(1, 'name')
  expect(name.parse('  abcde ')).toBe('abcde')
  expect(name.safeParse('\u200B').error?.issues.map((i) => i.message)).toEqual(['name'])
  expect(readProblem(name.safeParse('abcdef').error!.issues[0]!.message)).toEqual({ key: 'tooLong', max: 5 })
  expect(readProblem('name')).toEqual({ key: 'name', max: 0 })
})
