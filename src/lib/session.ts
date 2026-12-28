import 'server-only'
import { sql } from 'drizzle-orm'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { publicQuery, rows } from '@/db/with-company'
import { auth } from './auth'
import { AppError } from './errors'
import { PATH_HEADER } from './next-path'
import { isLeader, isManager, type Member, type Role } from './permissions'

/** The login of this request and its membership; null if signed out or deactivated. Read once per request. */
export const currentMember = cache(async (): Promise<Member | null> => {
  // A page cannot renew the cookie, so it must not renew the session either: GET /api/me/events does both.
  const session = await auth.api.getSession({ headers: await headers(), query: { disableRefresh: true } })
  if (!session) return null
  return memberOf(session.user.id)
})

export async function memberOf(userId: string): Promise<Member | null> {
  const [m] = await publicQuery((tx) =>
    rows<{ company_id: string; company_name: string; employee_id: string; role: Role; only_teams: string[] | null; leads: string[] }>(tx, sql`select * from app.companies_of_user(${userId}) limit 1`),
  )
  return m ? { userId, companyId: m.company_id, companyName: m.company_name, employeeId: m.employee_id, role: m.role, onlyTeams: m.only_teams, leads: m.leads } : null
}

/** For pages. A layout is not enough: it does not run again when moving between its pages. After signing in, the person comes back here. */
export async function memberPage(): Promise<Member> {
  const member = await currentMember()
  if (member) return member
  const path = (await headers()).get(PATH_HEADER)
  redirect(path && path !== '/' ? `/sign-in?next=${encodeURIComponent(path)}` : '/sign-in')
}
export async function managerPage(): Promise<Member> {
  const m = await memberPage()
  return isManager(m) ? m : redirect('/me')
}
/** For the screens of a team leader. Managers have their own. */
export async function leaderPage(): Promise<Member> {
  const m = await memberPage()
  return isManager(m) ? redirect('/') : isLeader(m) ? m : redirect('/me')
}

/** For actions and route handlers. */
export async function memberAction(): Promise<Member> {
  const m = await currentMember()
  if (!m) throw new AppError('not_signed_in')
  return m
}
