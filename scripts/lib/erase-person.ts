import type { Client } from 'pg'

export const PLACEHOLDER = 'Former employee'

/**
 * NFR-7: removes everything personal about a deactivated person, and their login. Shifts, answers and the change log
 * stay, under the placeholder name.
 */
export async function erasePerson(db: Client, employeeId: string): Promise<void> {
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

    await db.query('delete from push_subscriptions where employee_id = $1', [employeeId])
    await db.query('delete from invitations where employee_id = $1', [employeeId])
    await db.query('update employees set full_name = $2, email = null, phone = null, notes = null, user_id = null where id = $1', [employeeId, PLACEHOLDER])
    // Their login, and one left over from an invitation that was never completed. Sessions and password go with it.
    const logins = await db.query<{ id: string }>(
      `delete from auth.users u where (u.id = $1 or lower(u.email) = any($2)) and not exists (select from employees where user_id = u.id) returning id`,
      [person.user_id, person.addresses],
    )
    await db.query('delete from auth.verifications where value = any($1)', [logins.rows.map((l) => l.id)])
    await db.query('delete from auth.login_attempts where email = any($1)', [person.addresses])
    await db.query('commit')
  } catch (error) {
    await db.query('rollback')
    throw error
  }
}
