import { AppError } from './errors'

/**
 * For a form that saves everything it holds: `was` is what it was opened with, `now` the same values as they are saved
 * at this moment, read after the lock. If somebody changed one meanwhile, saving would put the old value back, so it
 * is refused. Events have their version number for this.
 */
export function requireUnchanged<T extends object>(was: T, now: T): void {
  const keys = Object.keys(now) as (keyof T)[]
  if (keys.some((key) => JSON.stringify(was[key] ?? null) !== JSON.stringify(now[key] ?? null))) throw new AppError('reload')
}
