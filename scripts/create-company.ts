import { randomBytes } from 'node:crypto'
import { getCountries } from 'libphonenumber-js'
import { Client } from 'pg'
import { z } from 'zod'
import { closePool } from '@/db/client'
import { AppError } from '@/lib/errors'
import { normalizePhone } from '@/lib/phone'
import { questions, reason, WrongAnswer } from './lib/ask'
import { newCompany } from './lib/new-company'

// Creates a company and its first owner (FR-ACC-2). There is no public sign-up.
const { ask, askFor, close } = questions()
const db = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL })

const readCountry = (answer: string) => {
  const code = answer.toUpperCase()
  if (!getCountries().some((c) => c === code)) throw new WrongAnswer('This is not a country code. Type two letters, for example MK.')
  return code
}

const readTimeZone = async (answer: string) => {
  const { rows } = await db.query<{ name: string }>('select name from pg_timezone_names where app.is_time_zone(name) and lower(name) = lower($1)', [answer.replaceAll(' ', '_')])
  if (!rows[0]) throw new WrongAnswer('This time zone is not known. Type a continent and a large city, for example Europe/Skopje.')
  return rows[0].name
}

const readPhone = (country: string) => (answer: string) => {
  try {
    return normalizePhone(answer, country)!
  } catch (error) {
    if (!(error instanceof AppError)) throw error
    throw new WrongAnswer(`This is not a phone number in ${country}. For another country, start with + and its number, for example +389 70 123 456.`)
  }
}

const readEmail = async (answer: string) => {
  if (!z.email().max(254).safeParse(answer).success) throw new WrongAnswer('This is not an email address. Type one like name@example.com.')
  const { rowCount } = await db.query('select from auth.users where lower(email) = lower($1)', [answer])
  if (rowCount) throw new WrongAnswer('Someone already signs in with this email address. Type another one.')
  return answer
}

try {
  await db.connect()
  const name = await ask('Company name')
  const country = await askFor('Country, two letters', readCountry, 'MK')
  const timeZone = await askFor('Time zone', readTimeZone, 'Europe/Skopje')
  const contactPhone = await askFor('Phone number that crew can call', readPhone(country))
  const ownerName = await ask("Owner's full name")
  const email = await askFor("Owner's email", readEmail)
  const password = randomBytes(12).toString('base64url')
  await newCompany({ name, country, timeZone, contactPhone, owner: { name: ownerName, email, password } })
  console.log(`\nCreated. Sign in with this email and the password ${password}\nChange it in Profile after signing in.`)
} catch (error) {
  console.error(`\nNothing was created: ${reason(error)}`)
  process.exitCode = 1
} finally {
  close()
  await db.end()
  await closePool()
}
