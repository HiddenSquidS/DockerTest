import { expect, test } from 'vitest'
import { splitLinks } from './links'

const links = (text: string) => splitLinks(text).filter((p) => p.href).map((p) => p.text)

test('web addresses become links, and nothing of the text is lost', () => {
  const notes = 'Door code 12.\nPlan: https://drive.example/file/d/1a?usp=sharing#top, map (http://maps.example/a_(b)). HTTPS://Example.com!'
  expect(links(notes)).toEqual(['https://drive.example/file/d/1a?usp=sharing#top', 'http://maps.example/a_(b)', 'HTTPS://Example.com'])
  expect(splitLinks(notes).map((p) => p.text).join('')).toBe(notes)
  expect(splitLinks('https://a.example:8080/Ѓорѓи')).toEqual([{ text: 'https://a.example:8080/Ѓорѓи', href: 'https://a.example:8080/%D0%83%D0%BE%D1%80%D1%93%D0%B8' }])
  expect(splitLinks('no address')).toEqual([{ text: 'no address' }])
})

test('nothing that could lead somewhere else than it seems', () => {
  for (const trick of [
    'javascript:alert(1)', 'data:text/html,x', 'ftp://files.example', 'www.example.com', 'https://', 'http://.',
    'https://bank.example@evil.example/', 'https://bank.example:443@evil.example', 'https://user:pw@evil.example',
    'https://bаnk.example', // a Cyrillic letter
    'https://2130706433/', 'https://%65vil.example', 'https://exa\u00ADmple.com', 'https://bank.example\u200B.evil.example', 'https://bank.example\\@evil.example',
    'https://bank.example/\u202Emoc.live',
  ]) expect([trick, links(trick)]).toEqual([trick, []])
  expect(links('https://a.example/"onclick="x')).toEqual(['https://a.example/'])
})
