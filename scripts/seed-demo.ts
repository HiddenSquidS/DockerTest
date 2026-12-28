import { eq, sql } from 'drizzle-orm'
import { closePool } from '@/db/client'
import { saveEvent } from '@/db/save-event'
import { employees, equipmentCategories, equipmentItems, equipmentUnits, eventBulkItems, events, eventShifts, eventTeams, eventUnits, shiftAssignments, teamMembers, teams } from '@/db/schema'
import { withCompany } from '@/db/with-company'
import { createLogin } from '@/lib/create-login'
import { addLocal, localShift, toInstant, toLocal } from '@/lib/time'
import { newCompany } from './lib/new-company'

// Invented data for development and browser tests. Every login has the password below.
export const DEMO_PASSWORD = 'demo-password-1'
if (process.env.NODE_ENV === 'production') throw new Error('Demo data is not for production')

const zone = 'Europe/Skopje'
const today = toLocal(new Date(), zone).slice(0, 10)
/** Local time, counted in days from today */
const day = (days: number, time: string) => toInstant(addLocal(`${today}T${time}`, localShift('2000-01-01T00:00', '2000-01-01T00:00').add({ days })), zone, 'earlier')

const { companyId, userId, employeeId: ownerId } = await newCompany({
  name: 'Vardar Sound', timeZone: zone, country: 'MK', contactPhone: '02 311 1222', contactEmail: 'office@vardar-sound.example',
  owner: { name: 'Elena Stojanovska', email: 'owner@demo.example', password: DEMO_PASSWORD },
})
const run = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(companyId, userId, fn)

const people = [
  { key: 'manager', fullName: 'Marko Petrovski', role: 'manager' as const, phone: '+38970200001' },
  { key: 'ana', fullName: 'Ana Ilievska', role: 'employee' as const, phone: '+38970200002' },
  { key: 'filip', fullName: 'Filip Dimov', role: 'employee' as const, phone: '+38970200003' },
  { key: 'sara', fullName: 'Sara Angelovska', role: 'employee' as const, phone: '+38970200004' },
  // Sees only the events and people of the team Drivers
  { key: 'limited', fullName: 'Igor Ristov', role: 'manager' as const, phone: '+38970200006', seesOnlyTeams: true },
]
const id: Record<string, string> = { owner: ownerId }
for (const { key, ...p } of people) {
  const email = `${key}@demo.example`
  const login = await createLogin({ email, name: p.fullName, password: DEMO_PASSWORD })
  const [row] = await run((tx) => tx.insert(employees).values({ companyId, ...p, email, userId: login }).returning())
  id[key] = row!.id
}
const [helper] = await run((tx) => tx.insert(employees).values({ companyId, fullName: 'Goran Trajkov', phone: '+38970200005', notes: 'Helps at large festivals. No login.' }).returning())
id.goran = helper!.id

const crews = [
  { name: 'Sound crew', people: ['ana', 'sara'], leader: 'ana' },
  { name: 'Lighting', people: ['sara', 'filip'] },
  { name: 'Drivers', people: ['filip', 'goran', 'limited'] },
]
const teamId: Record<string, string> = {}
await run(async (tx) => {
  for (const { name, people, leader } of crews) {
    const [team] = await tx.insert(teams).values({ companyId, name }).returning()
    teamId[name] = team!.id
    await tx.insert(teamMembers).values(people.map((who) => ({ companyId, teamId: team!.id, employeeId: id[who]!, isLeader: who === leader })))
  }
})

const unitsOf: Record<string, string[]> = {}
const bulk: Record<string, string> = {}
await run(async (tx) => {
  const names = ['Microphones', 'Mixers', 'Speakers', 'Backline', 'Cables', 'Lighting', 'Stage']
  const categories = Object.fromEntries((await tx.insert(equipmentCategories).values(names.map((name) => ({ companyId, name }))).returning()).map((c) => [c.name, c.id]))
  const individual: [string, string, string, string, string, number, 'musical' | 'miscellaneous'][] = [
    // key, name, brand, category, label prefix, units
    ['sm58', 'SM58 vocal microphone', 'Shure', 'Microphones', 'MIC', 8, 'musical'],
    ['m32', 'M32 digital mixer', 'Midas', 'Mixers', 'MIX', 2, 'musical'],
    ['pa', 'KARA II line array element', 'L-Acoustics', 'Speakers', 'PA', 6, 'musical'],
    ['amp', 'AC30 guitar amplifier', 'Vox', 'Backline', 'AMP', 3, 'musical'],
    ['drums', 'Stage Custom drum kit', 'Yamaha', 'Backline', 'DRM', 2, 'musical'],
    ['par', 'LED PAR light', 'Chauvet', 'Lighting', 'LED', 12, 'miscellaneous'],
  ]
  for (const [key, name, brand, category, prefix, count, itemGroup] of individual) {
    const [item] = await tx.insert(equipmentItems).values({ companyId, name, brand, categoryId: categories[category], itemGroup, tracking: 'individual' }).returning()
    const units = await tx.insert(equipmentUnits).values(Array.from({ length: count }, (_, i) => ({ companyId, itemId: item!.id, assetLabel: `${prefix}-${String(i + 1).padStart(2, '0')}`, serialNumber: `${prefix}${100200 + i * 7}` }))).returning()
    unitsOf[key] = units.map((u) => u.id)
  }
  await tx.update(equipmentUnits).set({ status: 'out_of_service', condition: 'damaged', notes: 'Speaker torn, at the repair shop' }).where(eq(equipmentUnits.id, unitsOf.amp![2]!))
  for (const [key, name, category, quantity] of [['xlr', 'XLR cable 10 m', 'Cables', 60], ['power', 'Power extension 16 A', 'Cables', 25], ['deck', 'Stage deck 2 x 1 m', 'Stage', 24]] as const) {
    const [item] = await tx.insert(equipmentItems).values({ companyId, name, categoryId: categories[category], itemGroup: 'miscellaneous', tracking: 'bulk', bulkQuantity: quantity }).returning()
    bulk[key] = item!.id
  }
})

type Plan = {
  name: string; place: string; address?: string; start: Date; end: Date; out: Date; back: Date; status: 'tentative' | 'confirmed' | 'cancelled'; notes?: string; teams?: string[]
  units: string[]; bulk: [string, number][]
  shifts: { name: string; from: Date; to: Date; crew: [string, 'pending' | 'accepted' | 'declined', string?][] }[]
}
const plans: Plan[] = [
  {
    name: 'Skopje Jazz Evening', place: 'Philharmonic Hall', address: 'Bulevar Goce Delchev 1, Skopje', status: 'confirmed', notes: 'Loading door is on the river side.', teams: ['Sound crew', 'Lighting'],
    start: day(2, '20:00'), end: day(2, '23:00'), out: day(2, '12:00'), back: day(3, '02:00'),
    units: [unitsOf.m32![0]!, ...unitsOf.sm58!.slice(0, 4), unitsOf.drums![0]!, unitsOf.amp![0]!], bulk: [['xlr', 20], ['power', 6]],
    shifts: [
      { name: 'Stage set-up', from: day(2, '13:00'), to: day(2, '17:00'), crew: [['ana', 'accepted', 'Stage'], ['filip', 'pending', 'Stage']] },
      { name: 'Show', from: day(2, '18:00'), to: day(2, '23:30'), crew: [['ana', 'pending', 'Sound'], ['sara', 'declined', 'Lights']] },
    ],
  },
  {
    name: 'Ohrid Summer Stage', place: 'Antique Theatre', address: 'Ilindenska, Ohrid', status: 'confirmed', teams: ['Sound crew', 'Drivers'],
    start: day(9, '19:00'), end: day(11, '23:00'), out: day(8, '08:00'), back: day(12, '14:00'),
    units: [...unitsOf.pa!, unitsOf.m32![1]!, ...unitsOf.par!.slice(0, 8)], bulk: [['xlr', 30], ['deck', 24]],
    shifts: [
      { name: 'Load and drive', from: day(8, '08:00'), to: day(8, '14:00'), crew: [['filip', 'accepted'], ['goran', 'pending']] },
      { name: 'Festival crew', from: day(9, '16:00'), to: day(12, '00:00'), crew: [['ana', 'accepted', 'Sound'], ['filip', 'accepted', 'Stage']] },
    ],
  },
  {
    name: 'Company party, Tikvesh winery', place: 'Tikvesh winery', address: 'Kavadarci', status: 'tentative', notes: 'Client confirms by the end of the week.', teams: ['Sound crew'],
    start: day(10, '18:00'), end: day(10, '23:30'), out: day(10, '10:00'), back: day(11, '12:00'),
    units: [unitsOf.m32![1]!, ...unitsOf.sm58!.slice(4, 6)], bulk: [['xlr', 12]],
    shifts: [{ name: 'Whole event', from: day(10, '10:00'), to: day(11, '01:00'), crew: [['sara', 'pending'], ['ana', 'pending']] }],
  },
  {
    name: 'Школски концерт', place: 'Dom na kultura, Bitola', status: 'tentative',
    start: day(20, '17:00'), end: day(20, '20:00'), out: day(20, '10:00'), back: day(20, '23:00'), units: [unitsOf.amp![2]!, unitsOf.drums![1]!], bulk: [['xlr', 10]], shifts: [],
  },
  {
    name: 'Autumn Fair', place: 'Skopje Fair', status: 'confirmed',
    start: day(-14, '10:00'), end: day(-13, '20:00'), out: day(-15, '15:00'), back: day(-12, '12:00'), units: [unitsOf.m32![0]!], bulk: [['deck', 12]],
    shifts: [{ name: 'Whole event', from: day(-14, '08:00'), to: day(-14, '21:00'), crew: [['filip', 'accepted']] }],
  },
]
for (const p of plans) {
  await run(async (tx) => {
    const [e] = await tx.insert(events).values({ companyId, name: p.name, locationName: p.place, locationAddress: p.address, timeZone: zone, startsAt: p.start, endsAt: p.end, gearOutAt: p.out, gearBackAt: p.back, notes: p.notes }).returning()
    const eventId = e!.id
    if (p.teams) await tx.insert(eventTeams).values(p.teams.map((name) => ({ companyId, eventId, teamId: teamId[name]! })))
    if (p.units.length) await tx.insert(eventUnits).values(p.units.map((unitId) => ({ companyId, eventId, unitId })))
    if (p.bulk.length) await tx.insert(eventBulkItems).values(p.bulk.map(([key, quantity]) => ({ companyId, eventId, itemId: bulk[key]!, quantity })))
    for (const s of p.shifts) {
      const [shift] = await tx.insert(eventShifts).values({ companyId, eventId, name: s.name, startsAt: s.from, endsAt: s.to }).returning()
      await tx.insert(shiftAssignments).values(s.crew.map(([who, , duty]) => ({ companyId, eventId, shiftId: shift!.id, employeeId: id[who]!, duty, assignedBy: id.manager })))
    }
    if (p.status === 'tentative') return
    await saveEvent(tx, eventId, () => tx.update(events).set({ status: p.status }).where(eq(events.id, eventId)))
    for (const s of p.shifts)
      for (const [who, response] of s.crew)
        if (response !== 'pending')
          await tx.execute(sql`update shift_assignments a set response = ${response}, asked_at = coalesce(asked_at, now()), responded_at = now(), responded_by = a.employee_id
                               from event_shifts s where s.id = a.shift_id and s.event_id = ${eventId} and s.name = ${s.name} and a.employee_id = ${id[who]!}`)
  })
}
await closePool()
console.log(`Demo company created. Sign in as owner, manager, limited, ana, filip or sara @demo.example with "${DEMO_PASSWORD}".`)
