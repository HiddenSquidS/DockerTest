import { Client } from 'pg'
import { createLogin } from '@/lib/create-login'
import { normalizePhone } from '@/lib/phone'

export type NewCompany = {
  name: string
  timeZone: string
  country: string
  contactPhone: string
  contactEmail?: string | null
  owner: { name: string; email: string; password: string }
}

/** Creates a company and its first owner. Needs the table owner's connection: the app itself may not add companies. */
export async function newCompany(input: NewCompany, connectionString = process.env.MIGRATOR_DATABASE_URL) {
  const phone = normalizePhone(input.contactPhone, input.country)
  const client = new Client({ connectionString })
  await client.connect()
  try {
    const userId = await createLogin(input.owner)
    try {
      await client.query('begin')
      const company = await client.query<{ id: string }>(
        'insert into companies (name, time_zone, country, contact_phone, contact_email) values ($1, $2, $3, $4, $5) returning id',
        [input.name, input.timeZone, input.country, phone, input.contactEmail || null],
      )
      const companyId = company.rows[0]!.id
      const employee = await client.query<{ id: string }>(
        "insert into employees (company_id, user_id, role, full_name, email) values ($1, $2, 'owner', $3, $4) returning id",
        [companyId, userId, input.owner.name, input.owner.email],
      )
      await client.query('commit')
      return { companyId, userId, employeeId: employee.rows[0]!.id }
    } catch (error) {
      await client.query('rollback')
      await client.query('delete from auth.users where id = $1', [userId]) // so that the command can simply be repeated
      throw error
    }
  } finally {
    await client.end()
  }
}
