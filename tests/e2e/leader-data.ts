import { Client } from 'pg'
import { testUrls } from '../integration/database'
import { makeWorld } from './me-world'

/**
 * The company of me-world.ts with a team: Lea leads Sound, with Kim and Nina, who has no login. Harbour Night and the
 * plan are events of Sound. Castle Ball is not, and Nina works there: Lea must not learn more than when.
 */
export async function leaderData() {
  const world = makeWorld()
  const db = new Client({ connectionString: testUrls(`backline_e2e_${process.env.E2E_PORT ?? '3100'}`).admin })
  await db.connect()
  const id = async (query: string, values: unknown[]) => (await db.query(query, values)).rows[0].id as string
  const login = (name: string) => id(`select id from employees where email = $1`, [`${name}@demo.example`])
  const person = (name: string, phone: string) => id(`insert into employees (company_id, full_name, phone) values ($1, $2, $3) returning id`, [world.companyId, name, phone])
  const team = async (name: string, members: string[], leader?: string) => {
    const made = await id(`insert into teams (company_id, name) values ($1, $2) returning id`, [world.companyId, name])
    for (const member of members) await db.query(`insert into team_members (company_id, team_id, employee_id, is_leader) values ($1, $2, $3, $4)`, [world.companyId, made, member, member === leader])
    return made
  }
  const put = (event: { id: string }, shift: string, who: string) =>
    db.query(`insert into shift_assignments (company_id, event_id, shift_id, employee_id) values ($1, $2, $3, $4)`, [world.companyId, event.id, shift, who])

  const [lea, kim] = [await login(world.lea), await login(world.kim)]
  const [nina, otto] = [await person('Nina Sound', '+38970300011'), await person('Otto Stage', '+38970300012')]
  const [sound] = [await team('Sound', [lea, kim, nina], lea), await team('Stage', [otto])]
  for (const event of [world.one, world.plan]) await db.query(`insert into event_teams (company_id, event_id, team_id) values ($1, $2, $3)`, [world.companyId, event.id, sound])
  await put(world.one, world.one.shifts['Set-up']!, otto)
  // Castle Ball at the time of the show of Harbour Night
  await db.query(`update event_shifts x set starts_at = y.starts_at, ends_at = y.ends_at from event_shifts y where x.id = $1 and y.id = $2`, [world.two.shifts.Show, world.one.shifts.Show])
  await put(world.two, world.two.shifts.Show!, nina)
  await db.end()
  return world
}
