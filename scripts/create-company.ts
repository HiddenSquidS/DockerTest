import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { closePool } from '@/db/client'
import { newCompany } from './lib/new-company'

// Creates a company and its first owner (FR-ACC-2). There is no public sign-up.
const rl = createInterface({ input: process.stdin, output: process.stdout })
const lines = rl[Symbol.asyncIterator]() // also works when the answers are piped in
async function ask(question: string, fallback?: string): Promise<string> {
  for (;;) {
    process.stdout.write(fallback ? `${question} [${fallback}]: ` : `${question}: `)
    const { value, done } = await lines.next()
    const answer = String(value ?? '').trim() || fallback
    if (answer) return answer
    if (done) throw new Error('No answer')
  }
}

try {
  const name = await ask('Company name')
  const country = (await ask('Country, two letters', 'MK')).toUpperCase()
  const timeZone = await ask('Time zone', 'Europe/Skopje')
  const contactPhone = await ask('Phone number that crew can call')
  const ownerName = await ask("Owner's full name")
  const email = await ask("Owner's email")
  const password = randomBytes(12).toString('base64url')
  await newCompany({ name, country, timeZone, contactPhone, owner: { name: ownerName, email, password } })
  console.log(`\nCreated. Sign in with this email and the password ${password}\nChange it in Profile after signing in.`)
} catch (error) {
  // The code only: a database message can contain what was typed.
  const e = error as { code?: string; message?: string; constraint?: string }
  console.error(`\nNothing was created: ${[e.code, e.constraint].filter(Boolean).join(' ') || e.message}`)
  process.exitCode = 1
} finally {
  rl.close()
  await closePool()
}
