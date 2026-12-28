import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { closePool } from '@/db/client'
import { saveEvent } from '@/db/save-event'
import { employees, equipmentItems, equipmentUnits, eventBulkItems, events, eventShifts, eventUnits, shiftAssignments } from '@/db/schema'
import { publicQuery, withCompany } from '@/db/with-company'
import { createLogin } from '@/lib/create-login'
import { addLocal, localShift, toInstant, toLocal } from '@/lib/time'
import { newCompany } from '../../scripts/lib/new-company'

// Run by me-world.ts with tsx: a company of its own for each test, and changes a manager or the server makes meanwhile.
const PASSWORD = 'demo-password-1'
const zone = 'Europe/Skopje'
const today = toLocal(new Date(), zone).slice(0, 10)
const day = (days: number, time: string) => toInstant(addLocal(`${today}T${time}`, localShift('2000-01-01T00:00', '2000-01-01T00:00').add({ days })), zone, 'earlier')

async function create() {
  const tag = randomUUID().slice(0, 8)
  const { companyId, userId, employeeId: ownerId } = await newCompany({
    name: `Crew ${tag}`, timeZone: zone, country: 'MK', contactPhone: '02 311 1222', owner: { name: 'Olga Owner', email: `olga-${tag}@demo.example`, password: PASSWORD },
  })
  const run = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(companyId, userId, fn)
  const person = async (key: string, fullName: string) => {
    const email = `${key}-${tag}@demo.example`
    const login = await createLogin({ email, name: fullName, password: PASSWORD })
    const [row] = await run((tx) => tx.insert(employees).values({ companyId, fullName, email, userId: login, phone: '+38970200002' }).returning())
    return { id: row!.id, login: `${key}-${tag}` }
  }
  const [kim, lea] = [await person('kim', 'Kim Crew'), await person('lea', 'Lea Crew')]
  const [unit, cable] = await run(async (tx) => {
    const [mixer] = await tx.insert(equipmentItems).values({ companyId, name: 'Digital mixer', itemGroup: 'musical', tracking: 'individual' }).returning()
    const [unit] = await tx.insert(equipmentUnits).values({ companyId, itemId: mixer!.id, assetLabel: 'MIX-7' }).returning()
    const [cable] = await tx.insert(equipmentItems).values({ companyId, name: 'Long cable', itemGroup: 'miscellaneous', tracking: 'bulk', bulkQuantity: 50 }).returning()
    return [unit!, cable!]
  })
  const event = (name: string, place: string, days: number, confirmed: boolean, crew: Record<string, string[]>) =>
    run(async (tx) => {
      const [startsAt, endsAt] = [day(days, '20:00'), day(days, '23:00')]
      const [e] = await tx.insert(events).values({ companyId, name, locationName: place, locationAddress: `${place} street 1, Skopje`, timeZone: zone, startsAt, endsAt, gearOutAt: day(days, '08:00'), gearBackAt: day(days, '23:30'), notes: `Door code of ${place}\nhttps://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/view?usp=sharing` }).returning()
      await tx.insert(eventUnits).values({ companyId, eventId: e!.id, unitId: unit.id })
      await tx.insert(eventBulkItems).values({ companyId, eventId: e!.id, itemId: cable.id, quantity: 12 })
      const shifts: Record<string, string> = {}
      for (const [shift, people] of Object.entries(crew)) {
        const [s] = await tx.insert(eventShifts).values({ companyId, eventId: e!.id, name: shift, startsAt: shift === 'Set-up' ? day(days, '09:00') : startsAt, endsAt: shift === 'Set-up' ? day(days, '12:00') : endsAt }).returning()
        shifts[shift] = s!.id
        await tx.insert(shiftAssignments).values(people.map((employeeId) => ({ companyId, eventId: e!.id, shiftId: s!.id, employeeId, assignedBy: ownerId })))
      }
      if (confirmed) await saveEvent(tx, e!.id, () => tx.update(events).set({ status: 'confirmed' }).where(eq(events.id, e!.id)))
      return { id: e!.id, name, place, shifts }
    })
  return {
    companyId, owner: `olga-${tag}`, kim: kim.login, lea: lea.login,
    one: await event(`Harbour Night ${tag}`, 'Harbour', 3, true, { 'Set-up': [kim.id], Show: [kim.id, lea.id] }),
    two: await event(`Castle Ball ${tag}`, 'Castle', 6, true, { Show: [kim.id] }),
    plan: await event(`Secret Plan ${tag}`, 'Nowhere', 5, false, { Show: [kim.id] }),
  }
}
export type World = Awaited<ReturnType<typeof create>>

/** What happens meanwhile on another screen */
const changes = {
  async moveShift(companyId: string, shiftId: string) {
    await withCompany(companyId, null, async (tx) => {
      const [s] = await tx.select().from(eventShifts).where(eq(eventShifts.id, shiftId))
      await saveEvent(tx, s!.eventId, () => tx.update(eventShifts).set({ startsAt: new Date(s!.startsAt.getTime() - 3_600_000) }).where(eq(eventShifts.id, shiftId)))
    })
  },
  async moveToFort(companyId: string, eventId: string) {
    await withCompany(companyId, null, (tx) => saveEvent(tx, eventId, () => tx.update(events).set({ locationName: 'Fort' }).where(eq(events.id, eventId))))
  },
  async cancel(companyId: string, eventId: string) {
    await withCompany(companyId, null, (tx) => saveEvent(tx, eventId, () => tx.update(events).set({ status: 'cancelled' }).where(eq(events.id, eventId))))
  },
  async endSessions(_companyId: string, login: string) {
    await publicQuery((tx) => tx.execute(sql`delete from auth.sessions where user_id = (select id from auth.users where email = ${`${login}@demo.example`})`))
  },
  /** As if signed in 20 days ago */
  async ageSession(_companyId: string, login: string) {
    await publicQuery((tx) => tx.execute(sql`update auth.sessions set expires_at = now() + interval '10 days' where user_id = (select id from auth.users where email = ${`${login}@demo.example`})`))
  },
}
export type Change = keyof typeof changes

const [what, companyId, id] = process.argv.slice(2)
if (what === 'create') console.log(JSON.stringify(await create()))
else await changes[what as Change](companyId!, id!)
await closePool()
