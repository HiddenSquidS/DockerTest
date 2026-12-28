import { answerSchema } from '@/features/me/schemas'
import { answerShift } from '@/features/me/service'
import { action } from '@/lib/action'
import { forOwnPages } from '@/lib/own-pages'

const answer = action(answerSchema, answerShift)

/**
 * Not a Server Action, because those cannot be given up: on a weak signal, one without an answer would hold back
 * every later one and send them all when the signal returns.
 */
export const POST = forOwnPages(async (request) => Response.json(await answer(await request.json().catch(() => null))))
