import { sql } from 'drizzle-orm'
import { seesPerson } from '@/db/scope'
import { rows, type Tx } from '@/db/with-company'
import { inOwnTeams } from '@/features/teams/queries'
import { isManager, type Member } from '@/lib/permissions'
import { formatPhone } from '@/lib/phone'

type Known = { teams: string | null; phone: string | null; email: string | null }

/**
 * What tells people of the same name apart: their teams, else their phone number, else their email, whatever is there
 * for each and different for all. If nothing is, all that is known.
 */
export function tellApart(namesakes: Known[]): string[] {
  for (const key of ['teams', 'phone', 'email'] as const) {
    const values = namesakes.flatMap((p) => p[key] ?? [])
    if (new Set(values).size === namesakes.length) return values
  }
  return namesakes.map((p) => [p.teams, p.phone, p.email].filter(Boolean).join(', '))
}

/**
 * How to name people wherever they are planned: "Ivan Isti (Sound)" if this member sees another active person of the
 * same name, else just the name. Nothing is added to someone they do not see (BR-18, BR-19).
 */
export async function planningNames(tx: Tx, member: Member): Promise<(id: string, name: string) => string> {
  const found = await rows<Known & { id: string; same: string }>(tx, sql`
    select * from (
      select p.id, lower(regexp_replace(trim(p.full_name), '\\s+', ' ', 'g')) as same, p.phone, ${isManager(member) ? sql`p.email` : sql`null`} as email,
             (select string_agg(t.name, ', ' order by lower(t.name)) from team_members m join teams t on t.id = m.team_id where m.employee_id = p.id and ${inOwnTeams(member, sql`t.id`)}) as teams,
             count(*) over (partition by lower(regexp_replace(trim(p.full_name), '\\s+', ' ', 'g'))) as people
        from employees p where p.deactivated_at is null and ${seesPerson(member, sql`p.id`)}) named
     where people > 1`)
  const more = new Map<string, string>()
  for (const group of Map.groupBy(found, (p) => p.same).values()) {
    const notes = tellApart(group.map((p) => ({ ...p, phone: p.phone && formatPhone(p.phone) })))
    group.forEach((p, i) => notes[i] && more.set(p.id, notes[i]))
  }
  return (id, name) => (more.has(id) ? `${name} (${more.get(id)})` : name)
}
