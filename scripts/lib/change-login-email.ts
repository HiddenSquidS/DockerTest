import type { Client } from 'pg'
import { z } from 'zod'
import { WrongAnswer } from './ask'

const emailSchema = z.email().max(254)

/** The address as it is saved, if this login can have it */
export async function newLoginEmail(db: Client, userId: string, email: string): Promise<string> {
  const address = email.trim().toLowerCase()
  if (!emailSchema.safeParse(address).success) throw new WrongAnswer('This is not an email address.')
  const taken = await db.query('select from auth.users where lower(email) = $1 and id <> $2', [address, userId])
  if (taken.rowCount) throw new WrongAnswer('Another login already uses this address.')
  return address
}

/**
 * Changes the address someone signs in with. The password and open sessions stay; reset links to the old address stop working.
 * Google is disconnected: its account often belongs to the old address, which may be lost, or never have been theirs. With
 * the new one they get in by a password, and can then connect Google again in their profile: only a login that never had a
 * Google account is recognised by its address (FR-ACC-7). Says how they signed in until now.
 */
export async function changeLoginEmail(db: Client, userId: string, email: string): Promise<{ google: boolean; password: boolean }> {
  await db.query('begin')
  try {
    const address = await newLoginEmail(db, userId, email)
    const old = await db.query<{ email: string }>('select lower(email) as email from auth.users where id = $1 for update', [userId])
    if (!old.rows[0]) throw new Error('No such login')
    await db.query('update auth.users set email = $2, updated_at = now() where id = $1', [userId, address])
    await db.query('delete from auth.verifications where value = $1', [userId])
    const google = await db.query("delete from auth.accounts where user_id = $1 and provider_id = 'google'", [userId])
    const password = await db.query("select from auth.accounts where user_id = $1 and provider_id = 'credential' and password is not null", [userId])
    await db.query('delete from auth.login_attempts where email = any($1)', [[old.rows[0].email, address]])
    await db.query('commit')
    return { google: google.rowCount! > 0, password: password.rowCount! > 0 }
  } catch (error) {
    await db.query('rollback')
    throw error
  }
}
