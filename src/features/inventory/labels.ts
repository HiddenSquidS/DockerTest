import { cleanText } from '@/lib/text'
import { MAX_NEW_UNITS } from './schemas'

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** MIC-2 before MIC-10 */
export const compareLabels = (a: string, b: string) => natural.compare(a, b)

const isWhole = (typed: string) => /^\d{1,9}$/.test(typed)

/** "MIC-", "08", "3" gives MIC-08, MIC-09, MIC-10: leading zeros set the width. None if a number is not a whole one, such as "1.5" or "1e2". */
export function numberedLabels(prefix: string, start: string, count: string): string[] {
  if (!isWhole(start) || !isWhole(count.trim())) return []
  return Array.from({ length: Math.min(Number(count), MAX_NEW_UNITS + 1) }, (_, i) => prefix.trimStart() + String(Number(start) + i).padStart(start.length, '0'))
}

/** Continues the numbering of the labels an item already has. */
export function nextNumber(labels: string[]): { prefix: string; start: string } {
  const last = labels.filter((l) => /\d$/.test(l)).sort(compareLabels).at(-1)
  const [, prefix = '', digits = ''] = last?.match(/^(.*?)(\d{1,9})$/) ?? []
  return { prefix, start: String(Number(digits) + 1).padStart(digits.length, '0') }
}

/** One label per line or between commas. A second column, as copied from a spreadsheet, is the serial number. */
export function pastedUnits(text: string): { assetLabel: string; serialNumber: string }[] {
  return text.split('\n').flatMap((line) => {
    const [first = '', serial = ''] = line.split('\t').map(cleanText)
    if (serial) return first ? [{ assetLabel: first, serialNumber: serial }] : []
    return first.split(',').map(cleanText).filter(Boolean).map((assetLabel) => ({ assetLabel, serialNumber: '' }))
  })
}

/** Labels that occur more than once, ignoring capitals as the database does. */
export function repeatedLabels(labels: string[]): string[] {
  const seen = new Set<string>()
  const repeated = new Map<string, string>()
  for (const label of labels) {
    const key = label.toLowerCase()
    if (seen.has(key)) repeated.set(key, label)
    seen.add(key)
  }
  return [...repeated.values()]
}
