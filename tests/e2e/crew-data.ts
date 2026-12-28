import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { Client } from 'pg'
import { testUrls } from '../integration/database'

/**
 * Own people and an own event in the demo company, with names nobody else uses. Written straight to the database, so
 * these tests depend on no other page.
 */
export async function crewData() {
  const db = new Client({ connectionString: testUrls(`backline_e2e_${process.env.E2E_PORT ?? '3100'}`).admin })
  await db.connect()
  const one = async (query: string, values: unknown[] = []) => (await db.query(query, values)).rows[0]
  const { company_id: company } = await one(`select company_id from employees where email = 'owner@demo.example'`)
  const tag = randomUUID().slice(0, 6)
  return {
    tag,
    close: () => db.end(),
    query: (query: string, values: unknown[]) => db.query(query, values),
    async person(name: string, email: string | null = `${randomUUID()}@example.com`) {
      const fullName = `${name} ${tag}`
      return { name: fullName, id: (await one(`insert into employees (company_id, full_name, email, phone) values ($1, $2, $3, '+38970300001') returning id`, [company, fullName, email])).id as string }
    },
    /** 18:00 to 23:00 on a day far from the demo events; gear from 10:00 until 02:00 */
    async event(name: string, inDays: number) {
      const row = await one(
        `insert into events (company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at)
         select $1, $2, 'Hall', zone, (d + interval '18 h') at time zone zone, (d + interval '23 h') at time zone zone, (d + interval '10 h') at time zone zone, (d + interval '26 h') at time zone zone
           from (select 'Europe/Skopje' as zone, date_trunc('day', now() at time zone 'Europe/Skopje') + make_interval(days => $3) as d) x returning id`,
        [company, `${name} ${tag}`, inDays],
      )
      return { id: row.id as string, name: `${name} ${tag}` }
    },
    /** Hours are counted from the start of the event. */
    async shift(event: { id: string }, name: string, from: number, to: number, people: { id: string }[] = []) {
      const { id } = await one(
        `insert into event_shifts (company_id, event_id, name, starts_at, ends_at)
         select company_id, id, $2, starts_at + make_interval(hours => $3), starts_at + make_interval(hours => $4) from events where id = $1 returning id`,
        [event.id, name, from, to],
      )
      for (const p of people) await db.query(`insert into shift_assignments (company_id, event_id, shift_id, employee_id) values ($1, $2, $3, $4)`, [company, event.id, id, p.id])
      return id as string
    },
    /** The same three steps as query 5.10 */
    async confirm(event: { id: string }) {
      await db.query('begin')
      await db.query(`select set_config('app.company_id', $1, true)`, [company])
      const { before } = await one(`select app.start_change($1) as before`, [event.id])
      await db.query(`update events set status = 'confirmed' where id = $1`, [event.id])
      await db.query(`select app.tell_crew($1, $2)`, [event.id, JSON.stringify(before)])
      await db.query('commit')
    },
  }
}

/** The crew part of the event page, whatever else is on it */
export const crewSection = (page: Page) => page.getByRole('region', { name: 'Crew', exact: true })

export async function expectNoSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
}
