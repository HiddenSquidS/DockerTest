import { AppError } from './errors'

export type Role = 'owner' | 'manager' | 'employee'

/** The signed-in person, as established on the server for this request. Never build one from browser input. */
export type Member = {
  userId: string
  companyId: string
  companyName: string
  employeeId: string
  role: Role
}

export const isManager = (m: Pick<Member, 'role'>) => m.role !== 'employee'

/** Requirements, section 2. Services call one of these first; hiding a button is never the only check. */
export function requireManager(m: Member) {
  if (!isManager(m)) throw new AppError('forbidden')
}
export function requireOwner(m: Member) {
  if (m.role !== 'owner') throw new AppError('forbidden')
}
/** Managers handle employees; only owners handle owners and managers, and roles. */
export function requireCanManage(m: Member, target: { role: Role }) {
  requireManager(m)
  if (target.role !== 'employee') requireOwner(m)
}
