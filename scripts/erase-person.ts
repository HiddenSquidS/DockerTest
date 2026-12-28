import { Client } from 'pg'
import { questions, reason } from './lib/ask'
import { erasePerson, PLACEHOLDER } from './lib/erase-person'
import { choosePerson, describe } from './lib/find-people'

// Removes the personal details of a former employee and keeps the event history (NFR-7). Cannot be undone.
const { ask, close } = questions()
const db = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL })
try {
  await db.connect()
  const person = await choosePerson(db, ask)
  console.log(`\n${describe(person)}\n`)
  if (person.active) {
    console.error('This person is still active. Deactivate them in the app first: that also takes care of their shifts.')
    process.exitCode = 1
  } else {
    console.log(`Name, email, phone, notes, teams, devices, login and Google connection will be deleted for good. Their past shifts stay, under the name "${PLACEHOLDER}".`)
    console.log('Backups still hold the details until they expire.')
    if ((await ask('Type ERASE to delete them, anything else to stop')) === 'ERASE') {
      const { permissionLeft } = await erasePerson(db, person.id)
      console.log('Erased.')
      if (permissionLeft) console.log('Their Google calendar could not be disconnected. Ask them to remove the app at myaccount.google.com, under third-party connections.')
    } else console.log('Nothing was changed.')
  }
} catch (error) {
  console.error(`\nNothing was changed: ${reason(error)}`)
  process.exitCode = 1
} finally {
  close()
  await db.end()
}
