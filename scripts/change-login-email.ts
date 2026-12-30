import { Client } from 'pg'
import { questions, reason } from './lib/ask'
import { changeLoginEmail, newLoginEmail } from './lib/change-login-email'
import { choosePerson, describe } from './lib/find-people'

// Changes the email address someone signs in with (FR-ACC-4). Changing it in the app only changes where messages go.
const { ask, askFor, close } = questions()
const db = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL })
try {
  await db.connect()
  const person = await choosePerson(db, ask)
  console.log(`\n${describe(person)}\n`)
  if (!person.user_id) {
    console.error('This person has no login. Invite them in the app.')
    process.exitCode = 1
  } else {
    const email = await askFor('New email address to sign in with', (answer) => newLoginEmail(db, person.user_id!, answer))
    if ((await ask(`Type YES to change the sign-in address of ${person.name} from ${person.login_email} to ${email}`)) === 'YES') {
      const { google, password } = await changeLoginEmail(db, person.user_id, email)
      console.log(`Changed. ${password ? 'The password stays the same.' : 'They have no password yet: they choose one with “Forgot your password?” and the new address.'} Messages still go to ${person.email ?? 'no email address'}: change that in the app, under People.`)
      if (google) console.log('Google is disconnected. They sign in with the password, and can then connect it again in their profile.')
    } else console.log('Nothing was changed.')
  }
} catch (error) {
  console.error(`\nNothing was changed: ${reason(error)}`)
  process.exitCode = 1
} finally {
  close()
  await db.end()
}
