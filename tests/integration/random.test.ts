import { Client } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { DbError } from '@/db/errors'
import { pushSubscriptions } from '@/db/schema'
import { getAttention } from '@/features/attention/queries'
import { markTold } from '@/features/attention/service'
import { getCrew } from '@/features/event-crew/queries'
import { eventPage, listEvents } from '@/features/events/queries'
import { getNextEvents } from '@/features/home/queries'
import { getItem } from '@/features/inventory/queries'
import { myEvents } from '@/features/me/queries'
import { ownShifts } from '@/features/me/types'
import { toAppError } from '@/lib/errors'
import { actions, randomFrom, type Done } from './random/actions'
import { makeKnowledge } from './random/knowledge'
import { brokenRules, expectedMessages, openOverlaps, overlapsOn } from './random/rules'
import { byId, letHoursPass, readState, type State } from './random/state'
import { makeCompany } from './world'

/**
 * Managers and crew do random things, also senseless ones, while time passes and a third of all sends fail. After
 * every step the rules are checked, and what each person knows from the messages that reached them.
 * Longer runs: SEED=7 STEPS=2000 npx vitest run tests/integration/random.test.ts
 * AT_ONCE=4 makes that many people act at the same moment, on what they saw before. Then only the rules are checked,
 * not who was told what.
 */
const SEED = Number(process.env.SEED ?? 1)
const STEPS = Number(process.env.STEPS ?? 120)
const AT_ONCE = Number(process.env.AT_ONCE ?? 1)

let admin: Client
beforeAll(async () => {
  admin = new Client({ connectionString: process.env.TEST_ADMIN_URL })
  await admin.connect()
})
afterAll(() => admin.end())

test(`random actions keep the rules: seed ${SEED}, ${STEPS} steps`, async () => {
  const random = randomFrom(SEED)
  const company = await makeCompany('Random')
  const managers = [company.owner, (await company.person({ role: 'manager' })).member]
  // One has email and phone, one email, one a phone only, and one a device and a phone
  const people = [await company.person(), await company.person({ phone: null }), await company.person({ email: null }), await company.person({ email: null })]
  await company.run((tx) => tx.insert(pushSubscriptions).values({ companyId: company.companyId, employeeId: people[3]!.id, endpoint: 'https://web.push.apple.com/1', p256dh: 'k', auth: 'a' }))
  const stock = [await company.unitItem('Mixer', 3), await company.unitItem('PA', 2), await company.bulkItem('XLR', 10), await company.bulkItem('Deck', 6)]
  const knowledge = makeKnowledge(company, random)
  const all = actions(company, { people, stock, previews: AT_ONCE === 1 }, random)
  const often = Object.entries(all).flatMap(([name, [weight]]) => Array<string>(weight * 5).fill(name))
  for (let i = 0; i < 4; i++) await all['create an event']![1](company.owner, await readState(company))

  const problems = new Set<string>()
  const succeeded = new Set<string>()
  for (let step = 1; step <= STEPS; step++) {
    if (random.chance(0.07)) {
      const hours = random.number(1, 5)
      await letHoursPass(admin, company.companyId, hours)
      knowledge.hoursPass(hours)
    }
    const before = await readState(company)
    const started = new Date()
    const names = Array.from({ length: AT_ONCE }, () => random.pick(often))
    const results = await Promise.all(names.map((name) => attempt(async () => all[name]![1](random.pick(managers), before) as Promise<Done>)))
    const after = await readState(company)
    const now = new Date()

    const report = (problem: string) => problems.add(`step ${step}, ${names.join(' + ')}: ${problem}`)
    results.forEach((r, i) => ('unexpected' in r ? report(r.unexpected) : 'refused' in r || succeeded.add(names[i]!)))
    const wrong = brokenRules(after, now)
    if (AT_ONCE === 1) wrong.push(...checkOneSave(before, after, now, results[0]!, knowledge.expectsUntil))
    if (step % 5 === 0) wrong.push(...(await checkScreens(after, now)))
    if (AT_ONCE === 1) {
      knowledge.afterStep(before, after)
      if (random.chance(0.3)) await knowledge.deliver(random.chance(0.4))
      const list = await getAttention(company.owner)
      wrong.push(...(await knowledge.check(after, list, now)))
      const unreached = list.flatMap((e) => e.causes.flatMap((c) => (c.kind === 'message' ? [{ event: e.id, ...c }] : [])))
      if (unreached.length && random.chance(0.1)) {
        const { event, employeeId, notificationIds } = random.pick(unreached)
        await markTold(company.owner, { notificationIds })
        knowledge.told(list, employeeId, event)
      }
    }
    // Times are whole minutes: when one begins during a step, a shift may have ended halfway.
    if (Math.floor(+started / 60_000) === Math.floor(Date.now() / 60_000)) wrong.forEach(report)
    if (problems.size > 20) break
  }
  expect([...problems]).toEqual([])
  expect(succeeded.size, 'kinds of actions that were not always refused').toBeGreaterThan(12)

  /** Every page opens, and those that work out something agree with the tables. */
  async function checkScreens(state: State, now: Date): Promise<string[]> {
    const wrong: string[] = []
    const [owner, manager] = managers as [typeof company.owner, typeof company.owner]
    const event = random.pick(state.events)
    await getNextEvents(manager)
    await listEvents(manager, { view: 'upcoming', cancelled: true })
    await listEvents(manager, { view: 'past' })
    await eventPage(manager, event.id)
    const crewList = (await getCrew(manager, event.id)).shifts.flatMap((s) => s.crew.flatMap((c) => c.overlaps.map((o) => [c.employeeId, o.shift.id, o.other.id].join() + (o.allowed ? '+' : ''))))
    if (crewList.sort().join(' ') !== overlapsOn(state, event.id).join(' ')) wrong.push('the crew list shows other overlaps')
    await getAttention(manager, event.id)
    await getItem(manager, random.pick(state.items).id)

    const causes = (await getAttention(owner)).flatMap((e) => e.causes)
    const overlaps = causes.flatMap((c) => (c.kind === 'overlap' ? [[c.overlap.employeeId, ...[c.overlap.shift.id, c.overlap.other.id].sort()].join()] : []))
    if (overlaps.sort().join(' ') !== openOverlaps(state, now).join(' ')) wrong.push('"Needs attention" shows other overlaps')
    const ahead = state.crew.filter((a) => byId(state.shifts, a.shiftId).endsAt > now)
    const declined = ahead.filter((a) => a.response === 'declined' && byId(state.events, a.eventId).status !== 'cancelled')
    if (causes.filter((c) => c.kind === 'declined').length !== declined.length) wrong.push('"Needs attention" shows other declined shifts')

    const person = random.pick(people)
    const copy = await myEvents(person.member)
    const shown = ownShifts(copy.events, +now).filter((s) => !s.event.cancelled).map((s) => s.id)
    const own = ahead.filter((a) => a.employeeId === person.id && byId(state.events, a.eventId).status === 'confirmed').map((a) => a.shiftId)
    if (shown.sort().join() !== own.sort().join()) wrong.push('"My shifts" shows other shifts')
    if (copy.events.some((e) => byId(state.events, e.id).status === 'tentative')) wrong.push('crew see a tentative event')
    return wrong
  }
}, STEPS * 500 + 20_000)

type Result = { done: Done } | { refused: string } | { unexpected: string }
/** A refusal has a code with a text for the screen. Anything else is a fault. */
async function attempt(action: () => Promise<Done>): Promise<Result> {
  try {
    return { done: await action() }
  } catch (error) {
    const { code } = toAppError(error)
    if (code !== 'unexpected') return { refused: code }
    return { unexpected: error instanceof DbError ? `database error ${error.message} ${error.constraint ?? ''}` : String(error) }
  }
}

/** Without what changes by itself when a second passes */
const stored = ({ open: _open, messages, ...tables }: State) => JSON.stringify([tables, messages.map((m) => m.id)])

function checkOneSave(before: State, after: State, now: Date, result: Result, expectsUntil: Parameters<typeof expectedMessages>[3]): string[] {
  const wrong: string[] = []
  if ('refused' in result && stored(before) !== stored(after)) wrong.push(`refused (${result.refused}), but something changed`)

  const fresh = after.messages.filter((m) => m.kind !== 'declined' && !before.messages.some((o) => o.id === m.id))
  const got = fresh.map((m) => `${m.eventId}/${m.employeeId} ${m.kind}${m.isUrgent ? '+sms' : ''}`).sort()
  const expected = [...expectedMessages(before, after, now, expectsUntil)].map(([who, what]) => `${who} ${what}`).sort()
  if (got.join() !== expected.join()) wrong.push(`told [${got}] instead of [${expected}]`)
  if (fresh.some((m) => m.live?.length !== m.data.changes.length)) wrong.push('a message is outdated the moment it is written')

  const done = 'done' in result ? result.done : undefined
  if (done?.previewed !== undefined && done.previewed !== done.told) wrong.push(`the preview said ${done.previewed} people, told were ${done.told}`)
  return wrong
}
