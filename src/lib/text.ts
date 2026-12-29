import { z } from 'zod'

const INVISIBLE = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu

/** Without control characters (the database refuses some) and spaces at the ends. Text in which nothing can be seen is empty. */
export function cleanText(typed: string): string {
  const text = typed.replace(/[^\P{Cc}\n\r\t]/gu, '').trim()
  return text.replace(INVISIBLE, '') ? text : ''
}

/** Any text that someone types. `.min(1, ...)` makes it required. Every schema starts from this. */
export const text = (max: number) => z.string().overwrite(cleanText).max(max, tooLong(max))

/** The mistake "too long" with its limit, as one key: "tooLong:200". readProblem() takes it apart for the message. */
export const tooLong = (max: number) => `tooLong:${max}`
/** `t('problems.' + key, { max })`, where the message says "Use at most {max} characters." */
export function readProblem(problem: string): { key: string; max: number } {
  const [key = '', max] = problem.split(':')
  return { key, max: Number(max ?? 0) }
}
