import type { Client } from 'pg'

export type FoundPerson = { id: string; user_id: string | null; company: string; name: string; role: string; email: string | null; login_email: string | null; phone: string | null; active: boolean }

/** People of all companies by part of a name, or by the exact email address of the person or of their login. */
export async function findPeople(db: Client, search: string): Promise<FoundPerson[]> {
  const { rows } = await db.query<FoundPerson>(
    `select p.id, p.user_id, c.name as company, p.full_name as name, p.role, p.email, u.email as login_email, p.phone, p.deactivated_at is null as active
       from employees p join companies c on c.id = p.company_id left join auth.users u on u.id = p.user_id
      where strpos(lower(p.full_name), lower($1)) > 0 or lower($1) in (lower(p.email), lower(u.email))
      order by c.name, p.full_name, p.id`,
    [search],
  )
  return rows
}

export const describe = (p: FoundPerson) =>
  [
    `  Name:        ${p.name}`,
    `  Company:     ${p.company}`,
    `  Role:        ${p.role}${p.active ? '' : ', deactivated'}`,
    `  Signs in as: ${p.login_email ?? '(no login)'}`,
    `  Email:       ${p.email ?? '-'}`,
    `  Phone:       ${p.phone ?? '-'}`,
  ].join('\n')

/** Asks until exactly one person is chosen. */
export async function choosePerson(db: Client, ask: (question: string) => Promise<string>): Promise<FoundPerson> {
  for (;;) {
    const found = await findPeople(db, await ask('Name or email of the person'))
    if (found.length === 0) {
      console.log('Nobody found. Try a part of the name.')
      continue
    }
    if (found.length === 1) return found[0]!
    found.forEach((p, i) => console.log(`\n${i + 1}.\n${describe(p)}`))
    const chosen = found[Number(await ask(`\nWhich one, 1 to ${found.length}? Anything else searches again`)) - 1]
    if (chosen) return chosen
  }
}
