import type { Client } from 'pg'

export const PLACEHOLDER = 'Former employee'

/**
 * How long the worker gets to take leave of Google. Normally that takes a minute, and it keeps trying. What is still there
 * after a day will hardly work any more, for example because the app is no longer set up for Google.
 */
const GOODBYE = '1 day'

/**
 * NFR-7: removes everything personal about a deactivated person, and their login. Shifts, answers and the change log
 * stay, under the placeholder name.
 *
 * A Google calendar of theirs was disconnected when they were deactivated (app.close_access), but its row stays until
 * the worker has taken the coming shifts out and given the permission back to Google. It holds a Google address and that
 * permission, so it must not stay for good; deleting it too early would leave the shifts and the permission at Google.
 * So this waits for the worker: it refuses for a day, and after that deletes the row. `permissionLeft` then says that
 * the person has to take the app off their Google account themselves.
 */
export async function erasePerson(db: Client, employeeId: string): Promise<{ permissionLeft: boolean }> {
  await endCalendars(db, employeeId)
  await db.query('begin')
  try {
    const { rows } = await db.query<{ user_id: string | null; addresses: string[]; active: boolean }>(
      `select p.user_id, p.deactivated_at is null as active,
              array(select lower(email) from (select p.email union select email from auth.users where id = p.user_id
                                              union select email from invitations where employee_id = p.id) x where email is not null) as addresses
         from employees p where p.id = $1 for update of p`,
      [employeeId],
    )
    const person = rows[0]
    if (!person) throw new Error('No such person')
    if (person.active) throw new Error('This person is still active. Deactivate them in the app first: that also takes care of their shifts.')

    // The worker holds no lock while it asks Google. If it is at work on one of these, it finds the row gone and stops.
    const calendars = await db.query<{ waiting: boolean }>(`select ended_at is null or ended_at > now() - interval '${GOODBYE}' as waiting from calendar_connections where employee_id = $1 for update`, [employeeId])
    if (calendars.rows.some((c) => c.waiting)) throw new Error('Their Google calendar is still being disconnected. Check that the worker runs, and try again in a few minutes. After a day this goes on without it.')
    await db.query('delete from calendar_connections where employee_id = $1', [employeeId]) // with its entries
    await db.query('delete from team_members where employee_id = $1', [employeeId])
    await db.query('delete from push_subscriptions where employee_id = $1', [employeeId])
    await db.query('delete from invitations where employee_id = $1', [employeeId])
    await db.query('update employees set full_name = $2, email = null, phone = null, notes = null, user_id = null where id = $1', [employeeId, PLACEHOLDER])
    // Their login, and one left over from an invitation that was never completed. Sessions, password and Google sign-in go with it.
    const logins = await db.query<{ id: string }>(
      `delete from auth.users u where (u.id = $1 or lower(u.email) = any($2)) and not exists (select from employees where user_id = u.id) returning id`,
      [person.user_id, person.addresses],
    )
    await db.query('delete from auth.verifications where value = any($1)', [logins.rows.map((l) => l.id)])
    await db.query('delete from auth.login_attempts where email = any($1)', [person.addresses])
    await db.query('commit')
    return { permissionLeft: calendars.rows.length > 0 }
  } catch (error) {
    await db.query('rollback')
    throw error
  }
}

/** Should one be open although the person is deactivated: ends it, so that the worker starts. Stays, also if erasing is refused. */
const endCalendars = (db: Client, employeeId: string) =>
  db.query(
    `update calendar_connections c set ended_at = now(), shares_busy = false, next_attempt_at = now()
       from employees p where p.id = c.employee_id and p.id = $1 and p.deactivated_at is not null and c.ended_at is null`,
    [employeeId],
  )
