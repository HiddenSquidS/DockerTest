import type { ActionResult } from '@/lib/action'
import type { AnswerInput } from './schemas'

const PATIENCE_MS = 15_000

export async function sendAnswer(input: AnswerInput): Promise<ActionResult<AnswerInput['answer']>> {
  try {
    const response = await fetch('/api/me/answer', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(PATIENCE_MS),
    })
    if (response.ok) return await response.json()
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') return { ok: false, error: 'no_answer' } // it may have been saved
    throw error
  }
  throw new Error('The answer was not saved')
}
