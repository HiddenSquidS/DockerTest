import type { useTranslations } from 'next-intl'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { CrewStrip } from './crew-strip'

const t = ((key: string) => key) as unknown as ReturnType<typeof useTranslations<'crew'>>
const pieces = (counts: Partial<Parameters<typeof CrewStrip>[0]['counts']>) =>
  [...renderToStaticMarkup(createElement(CrewStrip, { t, counts: { accepted: 0, waiting: 0, declined: 0, notAsked: 0, ...counts } })).matchAll(/flex-grow:(\d+)/g)].map((m) => Number(m[1]))

test('one piece per person as long as they fit, then one per answer, as long as its share', () => {
  expect(pieces({ accepted: 2, waiting: 1 })).toEqual([1, 1, 1])
  expect(pieces({ notAsked: 32 })).toHaveLength(32)
  expect(pieces({ accepted: 100, declined: 1, notAsked: 47 })).toEqual([100, 1, 47])
})
