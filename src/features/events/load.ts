import 'server-only'
import { notFound } from 'next/navigation'
import { toAppError } from '@/lib/errors'

/** For pages: an id that does not exist, is not an id, or belongs to another company shows "Page not found". */
export async function orNotFound<T>(load: Promise<T>): Promise<T> {
  try {
    return await load
  } catch (error) {
    if (toAppError(error).code === 'not_found') notFound()
    throw error
  }
}
