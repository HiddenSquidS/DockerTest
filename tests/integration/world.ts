import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '@/db/with-company'
import { employees, equipmentItems, equipmentUnits, events, eventShifts } from '@/db/schema'
import type { Member, Role } from '@/lib/permissions'
import { memberOf } from '@/lib/session'
import { newCompany } from '../../scripts/lib/new-company'

/** A fresh company with an owner who can sign in. Use one per test file, or per test if tests would disturb each other. */
export async function makeCompany(name = 'Test company') {
  const email = `owner-${randomUUID()}@example.com`
  const password = 'correct horse battery'
  const { companyId, userId } = await newCompany({ name, timeZone: 'Europe/Skopje', country: 'MK', contactPhone: '070 123 456', owner: { name: 'Olga Owner', email, password } })
  const owner = (await memberOf(userId))!
  const run = <T>(fn: (tx: Tx) => Promise<T>) => withCompany(companyId, userId, fn)

  return {
    companyId, owner, email, password, run,

    /** A person without a login. `member` is them as if signed in, for calling services directly. */
    async person(over: Partial<typeof employees.$inferInsert> & { role?: Role } = {}) {
      const [row] = await run((tx) => tx.insert(employees).values({ companyId, fullName: 'Petar Person', email: `p-${randomUUID()}@example.com`, phone: '+38970555111', ...over }).returning())
      const member: Member = { ...owner, employeeId: row!.id, role: row!.role }
      return { ...row!, member }
    },
    async unitItem(name = 'Shure SM58', units = 2) {
      return run(async (tx) => {
        const [item] = await tx.insert(equipmentItems).values({ companyId, name, itemGroup: 'musical', tracking: 'individual' }).returning()
        const made = units
          ? await tx.insert(equipmentUnits).values(Array.from({ length: units }, (_, i) => ({ companyId, itemId: item!.id, assetLabel: `U-${randomUUID().slice(0, 8)}-${i + 1}` }))).returning()
          : []
        return { ...item!, units: made }
      })
    },
    async bulkItem(name = 'XLR cable 10 m', quantity = 10) {
      return run(async (tx) => (await tx.insert(equipmentItems).values({ companyId, name, itemGroup: 'miscellaneous', tracking: 'bulk', bulkQuantity: quantity }).returning())[0]!)
    },
    /** Starts `inHours` from now and lasts `hours`; gear times are the same unless given. Tentative. */
    async event({ inHours = 24 * 30, hours = 4, ...over }: Partial<typeof events.$inferInsert> & { inHours?: number; hours?: number } = {}) {
      const startsAt = over.startsAt ?? hoursFromNow(inHours)
      const endsAt = over.endsAt ?? new Date(startsAt.getTime() + hours * 3_600_000)
      return run(async (tx) => (await tx.insert(events).values({ companyId, name: 'Summer Stage', locationName: 'City Park', timeZone: 'Europe/Skopje', startsAt, endsAt, gearOutAt: startsAt, gearBackAt: endsAt, ...over }).returning())[0]!)
    },
    async shift(event: { id: string; startsAt: Date; endsAt: Date }, over: Partial<typeof eventShifts.$inferInsert> = {}) {
      return run(async (tx) => (await tx.insert(eventShifts).values({ companyId, eventId: event.id, name: 'Set-up', startsAt: event.startsAt, endsAt: event.endsAt, ...over }).returning())[0]!)
    },
  }
}

/** Whole minutes, as forms give them */
export const hoursFromNow = (h: number) => new Date(Math.ceil((Date.now() + h * 3_600_000) / 60_000) * 60_000)
