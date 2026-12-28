import { AppError } from './errors'

export type Role = 'owner' | 'manager' | 'employee'

/** The signed-in person, as established on the server for this request. Never build one from browser input. */
export type Member = {
  userId: string
  companyId: string
  companyName: string
  employeeId: string
  role: Role
  /** For a manager who is limited to teams: those teams. They see no other events and people. null: no limit. */
  onlyTeams: string[] | null
  /** The teams this person leads. Gives an employee rights over the people of these teams; a manager has them anyway. */
  leads: string[]
}

export const isManager = (m: Pick<Member, 'role'>) => m.role !== 'employee'
/** Owners, and managers without a limit */
export const seesAll = (m: Pick<Member, 'role' | 'onlyTeams'>) => isManager(m) && m.onlyTeams === null
export const isLeader = (m: Pick<Member, 'leads'>) => m.leads.length > 0
/** The teams whose events and people this person may plan; null: all. For someone who plans nothing, an empty list. */
export const plansFor = (m: Pick<Member, 'role' | 'onlyTeams' | 'leads'>) => (isManager(m) ? m.onlyTeams : m.leads)

/** Requirements, section 2. Services call one of these first; hiding a button is never the only check. */
export function requireManager(m: Member) {
  if (!isManager(m)) throw new AppError('forbidden')
}
/** For what concerns the whole company: teams, deactivating people */
export function requireSeesAll(m: Member) {
  if (!seesAll(m)) throw new AppError('forbidden')
}
/** For what a team leader may do too: always together with requireEvent() and requirePerson() of src/db/scope.ts */
export function requirePlanner(m: Member) {
  if (!isManager(m) && !isLeader(m)) throw new AppError('forbidden')
}
export function requireOwner(m: Member) {
  if (m.role !== 'owner') throw new AppError('forbidden')
}
/** Managers handle employees; only owners handle owners and managers, and roles. */
export function requireCanManage(m: Member, target: { role: Role }) {
  requireManager(m)
  if (target.role !== 'employee') requireOwner(m)
}
