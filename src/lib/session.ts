import 'server-only'
import { sql } from 'drizzle-orm'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { publicQuery, rows } from '@/db/with-company'
import { auth } from './auth'
import { AppError } from './errors'
import { isManager, type Member, type Role } from './permissions'

/** The login of this request and its membership; null if signed out or deactivated. Read once per request. */
export const currentMember = cache(async (): Promise<Member | null> => {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) return null
  return memberOf(session.user.id)
})

export async function memberOf(userId: string): Promise<Member | null> {
  const [m] = await publicQuery((tx) =>
    rows<{ company_id: string; company_name: string; employee_id: string; role: Role }>(tx, sql`select * from app.companies_of_user(${userId}) limit 1`),
  )
  return m ? { userId, companyId: m.company_id, companyName: m.company_name, employeeId: m.employee_id, role: m.role } : null
}

/** For pages. A layout is not enough: it does not run again when moving between its pages. */
export async function memberPage(): Promise<Member> {
  return (await currentMember()) ?? redirect('/sign-in')
}
export async function managerPage(): Promise<Member> {
  const m = await memberPage()
  return isManager(m) ? m : redirect('/me')
}

/** For Server Actions and route handlers. */
export async function memberAction(): Promise<Member> {
  const m = await currentMember()
  if (!m) throw new AppError('not_signed_in')
  return m
}
