import 'server-only'
import { notFound } from 'next/navigation'
import { isMissing } from '@/lib/errors'

/** For pages: an id that does not exist, is not an id, or belongs to another company shows "Page not found". */
export async function orNotFound<T>(load: Promise<T>): Promise<T> {
  try {
    return await load
  } catch (error) {
    if (isMissing(error)) notFound()
    throw error
  }
}
