import type { Client } from 'pg'

/** Changes the address someone signs in with. The password and open sessions stay; reset links to the old address stop working. */
export async function changeLoginEmail(db: Client, userId: string, email: string): Promise<void> {
  const address = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error('This is not an email address.')
  await db.query('begin')
  try {
    const taken = await db.query('select from auth.users where lower(email) = $1 and id <> $2', [address, userId])
    if (taken.rowCount) throw new Error('Another login already uses this address.')
    const old = await db.query<{ email: string }>('select lower(email) as email from auth.users where id = $1 for update', [userId])
    if (!old.rows[0]) throw new Error('No such login')
    await db.query('update auth.users set email = $2, updated_at = now() where id = $1', [userId, address])
    await db.query('delete from auth.verifications where value = $1', [userId])
    await db.query('delete from auth.login_attempts where email = any($1)', [[old.rows[0].email, address]])
    await db.query('commit')
  } catch (error) {
    await db.query('rollback')
    throw error
  }
}
