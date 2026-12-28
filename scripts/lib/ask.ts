import { createInterface } from 'node:readline/promises'

/** Thrown by a `read` below: the sentence is shown and the question comes again. */
export class WrongAnswer extends Error {}

/** Questions on the command line. Also works when the answers are piped in. */
export function questions() {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const lines = rl[Symbol.asyncIterator]()
  async function ask(question: string, fallback?: string): Promise<string> {
    for (;;) {
      process.stdout.write(fallback ? `${question} [${fallback}]: ` : `${question}: `)
      const { value, done } = await lines.next()
      const answer = String(value ?? '').trim() || fallback
      if (answer) return answer
      if (done) throw new Error('No answer')
    }
  }
  return {
    ask,
    /** Asks until `read` accepts the answer, and returns what it makes of it. */
    async askFor<T>(question: string, read: (answer: string) => T | Promise<T>, fallback?: string): Promise<T> {
      for (;;) {
        try {
          return await read(await ask(question, fallback))
        } catch (error) {
          if (!(error instanceof WrongAnswer)) throw error
          console.log(`${error.message}\n`)
        }
      }
    },
    close: () => rl.close(),
  }
}

/** An error as text for the operator. The code only: a database message can contain names and addresses. */
export function reason(error: unknown): string {
  const e = error as { code?: string; message?: string; constraint?: string }
  return [e.code, e.constraint].filter(Boolean).join(' ') || e.message || 'unknown'
}
