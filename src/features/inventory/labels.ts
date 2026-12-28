import { MAX_NEW_UNITS } from './schemas'

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** MIC-2 before MIC-10 */
export const compareLabels = (a: string, b: string) => natural.compare(a, b)

/** "MIC-", "08", 3 gives MIC-08, MIC-09, MIC-10: leading zeros set the width. */
export function numberedLabels(prefix: string, start: string, count: number): string[] {
  if (!/^\d{1,9}$/.test(start) || !(count >= 1)) return []
  return Array.from({ length: Math.min(count, MAX_NEW_UNITS + 1) }, (_, i) => prefix.trimStart() + String(Number(start) + i).padStart(start.length, '0'))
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
    const [first = '', serial = ''] = line.split('\t').map((cell) => cell.trim())
    if (serial) return first ? [{ assetLabel: first, serialNumber: serial }] : []
    return first.split(',').map((l) => l.trim()).filter(Boolean).map((assetLabel) => ({ assetLabel, serialNumber: '' }))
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
