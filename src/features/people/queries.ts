import { sql } from 'drizzle-orm'
import { companies } from '@/db/schema'
import { rows, withCompany } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import { requireManager, type Member, type Role } from '@/lib/permissions'

/** Can this person sign in, and if not, how far is the invitation? */
export type LoginState = 'none' | 'invited' | 'expired' | 'active'

const loginState = sql`case when p.user_id is not null then 'active' when i.id is null then 'none' when i.expires_at > now() then 'invited' else 'expired' end`
const openInvitation = sql`left join invitations i on i.employee_id = p.id and i.accepted_at is null and i.revoked_at is null`

export type PersonRow = { id: string; name: string; role: Role; email: string | null; phone: string | null; inactive: boolean; login: LoginState }

export async function listPeople(member: Member): Promise<PersonRow[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, (tx) =>
    rows<PersonRow>(
      tx,
      sql`select p.id, p.full_name as name, p.role, p.email, p.phone, p.deactivated_at is not null as inactive, ${loginState} as login
          from employees p ${openInvitation} order by lower(p.full_name), p.id`,
    ),
  )
}

/** What a phone number without a country code means */
export async function companyCountry(member: Member): Promise<string> {
  requireManager(member)
  const [company] = await withCompany(member.companyId, member.userId, (tx) => tx.select({ country: companies.country }).from(companies))
  return company!.country
}

export type PersonShift = {
  id: string
  name: string
  starts_at: Date
  ends_at: Date
  duty: string | null
  /** 'notAsked' while the event is a plan nobody has heard of */
  answer: 'notAsked' | 'pending' | 'accepted' | 'declined'
  event_id: string
  event_name: string
  event_status: 'tentative' | 'confirmed' | 'cancelled'
  time_zone: string
}
export type Person = PersonRow & {
  notes: string | null
  /** The address they sign in with; it stays when `email` changes. */
  login_email: string | null
  invited_at: Date | null
  invitation_expires_at: Date | null
  /** Nobody else could manage the company: no deactivating, no other role (BR-12). */
  only_owner: boolean
  company_time_zone: string
  company_country: string
  shifts: PersonShift[]
}

export async function getPerson(member: Member, id: string): Promise<Person> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const [person] = await rows<Omit<Person, 'shifts'>>(
      tx,
      sql`select p.id, p.full_name as name, p.role, p.email, p.phone, p.notes, p.deactivated_at is not null as inactive,
                 ${loginState} as login, u.email as login_email, i.created_at as invited_at, i.expires_at as invitation_expires_at,
                 c.time_zone as company_time_zone, c.country as company_country,
                 p.role = 'owner' and p.user_id is not null and p.deactivated_at is null and not exists (
                   select from employees o where o.id <> p.id and o.role = 'owner' and o.user_id is not null and o.deactivated_at is null) as only_owner
          from employees p join companies c on c.id = p.company_id left join auth.users u on u.id = p.user_id ${openInvitation}
          where p.id = ${id}`,
      ['invited_at', 'invitation_expires_at'],
    )
    if (!person) throw new AppError('not_found')
    const shifts = await rows<PersonShift>(
      tx,
      sql`select s.id, s.name, s.starts_at, s.ends_at, a.duty, e.id as event_id, e.name as event_name, e.status as event_status, e.time_zone,
                 case when a.response = 'pending' and a.asked_at is null then 'notAsked' else a.response end as answer
          from shift_assignments a join event_shifts s on s.id = a.shift_id join events e on e.id = s.event_id
          where a.employee_id = ${id} and s.ends_at > now() order by s.starts_at, s.id`,
      ['starts_at', 'ends_at'],
    )
    return { ...person, shifts }
  })
}
