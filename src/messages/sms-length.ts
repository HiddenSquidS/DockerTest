import { SegmentedMessage } from 'sms-segments-calculator'

const known = new Map<string, boolean>()
function inBasicAlphabet(character: string): boolean {
  if (!known.has(character)) known.set(character, new SegmentedMessage(character).encodingName === 'GSM-7')
  return known.get(character)!
}

/** What the provider charges for: 160 characters of the basic alphabet (GSM-7) are one part, others only 70. */
export function smsParts(text: string) {
  const { encodingName, segmentsCount } = new SegmentedMessage(text)
  return { basic: encodingName === 'GSM-7', parts: segmentsCount }
}

/** One part, or two if a name needs another alphabet such as Cyrillic */
export function fitsSms(text: string): boolean {
  if (text.length > 160) return false // counting exactly is slow
  const { basic, parts } = smsParts(text)
  return parts <= (basic ? 1 : 2)
}

const replacements: Record<string, string> = { đ: 'd', Đ: 'D', ł: 'l', Ł: 'L', ı: 'i', œ: 'oe', Œ: 'OE', '…': '...', '×': 'x', '·': '-', '•': '-' }

/**
 * Keeps an SMS in the basic alphabet where that loses nothing: one "š", long dash or curly quote would halve its
 * length. Cyrillic letters stay as typed.
 */
export const plain = (text: string) =>
  [...text.normalize('NFC')]
    .map((c) => {
      if (inBasicAlphabet(c)) return c
      if (/\s/.test(c)) return ' '
      if (/\p{Dash_Punctuation}/u.test(c)) return '-'
      if (/[\u0060\u2018\u2019\u201A\u02BC]/.test(c)) return "'"
      if (/[\u201C-\u201F\u00AB\u00BB]/.test(c)) return '"'
      const letter = c.normalize('NFD').replace(/\p{Mark}/gu, '')
      return /^[A-Za-z]$/.test(letter) ? letter : (replacements[c] ?? c)
    })
    .join('')
