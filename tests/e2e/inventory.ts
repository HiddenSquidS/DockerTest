import { expect, type Page } from '@playwright/test'
import { Client } from 'pg'
import { testUrls } from '../integration/database'

/** A confirmed event of the demo company with this item on it, far enough ahead not to disturb others. */
export async function bookOnEvent(eventName: string, itemName: string, gear: { labels: string[] } | { quantity: number }) {
  const db = new Client({ connectionString: testUrls(`backline_e2e_${process.env.E2E_PORT ?? '3100'}`).admin })
  await db.connect()
  const { rows: [item] } = await db.query('select id, company_id from equipment_items where name = $1', [itemName])
  await db.query(`select set_config('app.company_id', $1, false)`, [item.company_id]) // the stock check needs it
  const { rows: [event] } = await db.query(
    `insert into events (company_id, name, location_name, time_zone, starts_at, ends_at, gear_out_at, gear_back_at)
     select $1, $2, 'Test hall', 'Europe/Skopje', t, t + interval '4 hours', t, t + interval '4 hours' from (select date_trunc('hour', now()) + interval '70 days' as t) x returning id`,
    [item.company_id, eventName],
  )
  if ('labels' in gear) await db.query('insert into event_units (company_id, event_id, unit_id) select company_id, $1, id from equipment_units where asset_label = any($2)', [event.id, gear.labels])
  else await db.query('insert into event_bulk_items (company_id, event_id, item_id, quantity) values ($1, $2, $3, $4)', [item.company_id, event.id, item.id, gear.quantity])
  await db.query(`update events set status = 'confirmed' where id = $1`, [event.id])
  await db.end()
}

export async function createItem(page: Page, name: string, quantity?: number) {
  await page.goto('/inventory/new')
  await page.getByLabel('Name', { exact: true }).fill(name)
  if (quantity !== undefined) {
    await page.getByLabel('Only the number').check()
    await page.getByLabel('How many do you own?').fill(String(quantity))
  }
  await page.getByRole('button', { name: 'Create item' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

export async function unitAction(page: Page, label: string, action: string) {
  await page.getByRole('button', { name: `Actions for ${label}` }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

export const unique = (name: string) => `${name} ${Math.random().toString(36).slice(2, 7)}`
