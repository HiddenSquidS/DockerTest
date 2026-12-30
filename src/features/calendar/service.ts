import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import { calendarConnections as connections, calendarEntries, companies, employees } from '@/db/schema'
import { sessions, users } from '@/db/schema/auth'
import { withCompany, type Tx } from '@/db/with-company'
import { tellConnected } from '@/features/google/tell'
import { BUSY_SCOPE } from '@/google/client'
import { auth } from '@/lib/auth'
import { AppError } from '@/lib/errors'
import { requireOwner, type Member } from '@/lib/permissions'
import { seal } from '@/lib/secret-box'

// Connecting and disconnecting. What stands in the calendars is the work of src/worker/calendars.ts: it compares, so
// nothing here or elsewhere has to report a change to it.

/** What someone has just allowed at Google. `scopes` holds everything that `for` needs; `sub` and `email` say which account. */
export type CalendarGrant = { for: 'calendar' | 'busy' | 'company'; sub: string; email: string; refreshToken: string; scopes: string[] }
export type CalendarKind = 'personal' | 'company'

/** A person has one calendar of their own, and the company has one, whoever connected it. */
const ofKind = (member: Member, kind: CalendarKind) => and(eq(connections.kind, kind), kind === 'personal' ? eq(connections.employeeId, member.employeeId) : undefined)
/** The worker does the rest: see the comment on the table in the migration. */
const ended = { endedAt: sql`now()`, sharesBusy: false, nextAttemptAt: sql`now()` }

/**
 * Called by /api/google/callback, with a permission that is good. With the same Google account as before, the calendar
 * there goes on, also if the worker is just about to take leave of it. With another one, a new calendar is made there.
 * Unless it was only renewed, the login's address hears of it.
 *
 * If Google had refused the app this one calendar, a new permission does not open it: it may belong to someone else by now,
 * or to other settings of this server. So the app then makes another one and leaves the old one alone.
 */
export async function connectCalendar(member: Member, grant: CalendarGrant, headers: Headers | null): Promise<void> {
  const kind = grant.for === 'company' ? 'company' : 'personal'
  if (kind === 'company') requireOwner(member)
  const session = headers ? await auth.api.getSession({ headers, query: { disableRefresh: true } }) : undefined
  const tell = await withCompany(member.companyId, member.userId, async (tx) => {
    await takeTurns(tx, member, kind)
    if (headers) {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, member.userId)).for('update')
      if (!session || !(await tx.$count(sessions, and(eq(sessions.id, session.session.id), eq(sessions.userId, member.userId))))) throw new AppError('not_signed_in')
    }
    await tx.update(connections).set(ended).where(and(ofKind(member, kind), isNull(connections.endedAt), ne(connections.googleSub, grant.sub)))
    const [known] = await tx
      .select({ id: connections.id, sharesBusy: connections.sharesBusy, endedAt: connections.endedAt, lastError: connections.lastError })
      .from(connections)
      .where(and(ofKind(member, kind), eq(connections.googleSub, grant.sub)))
      .orderBy(sql`${connections.endedAt} desc nulls first`)
      .limit(1)
    const permission = {
      employeeId: member.employeeId,
      googleEmail: grant.email,
      refreshToken: seal('calendar-permission', grant.refreshToken),
      // The new permission replaces the old one, so it has to be good for this too.
      sharesBusy: grant.for === 'busy' || (known !== undefined && known.sharesBusy && grant.scopes.includes(BUSY_SCOPE)),
    }
    // Without synced_at the worker comes at once, and so finds out whether the permission works.
    const isLost = known?.lastError === 'google_forbidden'
    if (isLost) await tx.delete(calendarEntries).where(eq(calendarEntries.connectionId, known.id))
    if (known) await tx.update(connections).set({ ...permission, ...(isLost && { calendarId: null, calendarLabel: null }), endedAt: null, refusedAt: null, attempts: 0, lastError: null, syncedAt: null, nextAttemptAt: sql`now()` }).where(eq(connections.id, known.id))
    else await tx.insert(connections).values({ ...permission, companyId: member.companyId, kind, googleSub: grant.sub })
    if (known && !known.endedAt) return undefined
    return (await tx.select({ email: users.email }).from(users).where(eq(users.id, member.userId)))[0]!.email
  })
  if (tell) void tellConnected(tell, kind === 'company' ? 'companyCalendarConnected' : 'calendarConnected')
}

/**
 * Two windows, or two owners, connect one after the other. The person's row is also what deactivating them and changing
 * their role changes, so the one that comes second sees the first.
 */
async function takeTurns(tx: Tx, member: Member, kind: CalendarKind) {
  if (kind === 'company') await tx.select({ id: companies.id }).from(companies).for('no key update')
  const [me] = await tx.select({ role: employees.role, deactivatedAt: employees.deactivatedAt }).from(employees).where(eq(employees.id, member.employeeId)).for('no key update')
  if (!me || me.deactivatedAt) throw new AppError('not_signed_in')
  if (kind === 'company' && me.role !== 'owner') throw new AppError('forbidden')
}

/** Everyone their own, and any owner that of the company */
export async function disconnectCalendar(member: Member, { kind }: { kind: CalendarKind }): Promise<void> {
  if (kind === 'company') requireOwner(member)
  await withCompany(member.companyId, member.userId, async (tx) => {
    await takeTurns(tx, member, kind)
    await tx.update(connections).set(ended).where(and(ofKind(member, kind), isNull(connections.endedAt)))
  })
}

/** Planners no longer see when this person is busy. Their shifts still go to the calendar. */
export async function stopSharingBusy(member: Member): Promise<void> {
  await withCompany(member.companyId, member.userId, async (tx) => {
    await takeTurns(tx, member, 'personal')
    await tx.update(connections).set({ sharesBusy: false }).where(and(ofKind(member, 'personal'), isNull(connections.endedAt)))
  })
}
