import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { testUrls } from '../integration/database'

/**
 * Items and events of a test's own, written straight into the database of the running server, so that these tests need
 * no other screens and touch no demo records. Names end in `tag`.
 */
export async function gearData() {
  const db = new Client({ connectionString: testUrls(`backline_e2e_${process.env.E2E_PORT ?? '3100'}`).admin })
  await db.connect()
  const { rows: [demo] } = await db.query<{ company_id: string }>("select company_id from employees where email = 'owner@demo.example'")
  const company = demo!.company_id
  await db.query("select set_config('app.company_id', $1, false)", [company])
  const tag = randomUUID().slice(0, 6)
  const insert = async (text: string, values: unknown[]) => (await db.query<{ id: string }>(`${text} returning id`, [company, ...values])).rows[0]!.id

  return {
    tag,
    close: () => db.end(),
    query: (text: string, values: unknown[]) => db.query(text, values),
    /** Labels are "<prefix>-<tag>-1", "-2" and so on. */
    async units(name: string, prefix: string, count: number) {
      const item = await insert("insert into equipment_items (company_id, name, brand, item_group, tracking) values ($1, $2, 'Testo', 'musical', 'individual')", [`${name} ${tag}`])
      const units: string[] = []
      for (let i = 1; i <= count; i++) units.push(await insert('insert into equipment_units (company_id, item_id, asset_label) values ($1, $2, $3)', [item, `${prefix}-${tag}-${i}`]))
      return { name: `${name} ${tag}`, item, units, label: (i: number) => `${prefix}-${tag}-${i}` }
    },
    async pieces(name: string, quantity: number) {
      const item = await insert("insert into equipment_items (company_id, name, item_group, tracking, bulk_quantity) values ($1, $2, 'miscellaneous', 'bulk', $3)", [`${name} ${tag}`, quantity])
      return { name: `${name} ${tag}`, item }
    },
    /** Gear leaves 2 hours before the start and is back 2 hours after the end. Times are hours from now. */
    event: (name: string, status: 'tentative' | 'confirmed', from: number, to: number) =>
      insert(
        `insert into events (company_id, name, location_name, time_zone, status, starts_at, ends_at, gear_out_at, gear_back_at)
         select $1, $2, 'Test hall', 'Europe/Skopje', $3, h + $4 * i, h + $5 * i, h + ($4 - 2) * i, h + ($5 + 2) * i from (select date_trunc('hour', now()) as h, interval '1 hour' as i) x`,
        [`${name} ${tag}`, status, from, to],
      ),
    book: (event: string, unit: string) => insert('insert into event_units (company_id, event_id, unit_id) values ($1, $2, $3)', [event, unit]),
  }
}
