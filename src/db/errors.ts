/** A database error reduced to its code and rule name. The original holds the values being saved, so it never leaves here. */
export class DbError extends Error {
  constructor(
    readonly code: string,
    readonly constraint?: string,
  ) {
    super(`db ${code}${constraint ? ` ${constraint}` : ''}`)
    this.name = 'DbError'
  }
}

type PgLike = { code?: unknown; constraint?: unknown; cause?: unknown }

/** Finds the PostgreSQL error inside Drizzle's wrapper. Everything that is not a database error passes unchanged. */
export function toSafeError(error: unknown): unknown {
  for (let e = error as PgLike | undefined, depth = 0; e && depth < 5; e = e.cause as PgLike | undefined, depth++) {
    if (e instanceof DbError) return e
    if (typeof e.code === 'string' && (/^[0-9A-Z]{5}$/.test(e.code) || /^E[A-Z]+$/.test(e.code)))
      return new DbError(e.code, typeof e.constraint === 'string' ? e.constraint : undefined)
  }
  // Drizzle's own wrapper prints the query and its values, whatever is inside.
  if (error instanceof Error && error.message.startsWith('Failed query')) return new DbError('unknown')
  return error
}
