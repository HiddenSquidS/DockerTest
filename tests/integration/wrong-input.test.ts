import { randomUUID } from 'node:crypto'
import { beforeAll, expect, test, vi } from 'vitest'
import { POST as act } from '@/app/api/actions/[area]/[name]/route'
import { POST as signIn } from '@/app/api/auth/[...all]/route'
import { POST as savePush } from '@/app/api/push/route'
import type { ActionResult } from '@/lib/action'
import { resetLinkWorks } from '@/lib/auth'
import type { Member } from '@/lib/permissions'
import { makeCompany } from './world'

// What no form sends, but anyone can: it is refused as wrong input, and is not an error of the app in the operator's log.
const signedIn = vi.hoisted(() => ({ member: null as Member | null }))
vi.mock('@/lib/session', async (original) => ({ ...(await original<typeof import('@/lib/session')>()), memberAction: async () => signedIn.member, currentMember: async () => signedIn.member }))

type Handler = (input: unknown, key: string) => Promise<ActionResult<unknown>>
const handlers = Object.entries(import.meta.glob<Record<string, Handler>>('/src/features/*/handlers.ts', { eager: true }))
  .flatMap(([file, module]) => Object.entries(module).map(([name, handler]) => ({ name: `${file.split('/')[3]}/${name}`, handler })))
const answer = async (name: string, input: unknown) => {
  const result = await handlers.find((h) => h.name === name)!.handler(input, randomUUID())
  return result.ok ? 'ok' : result.error
}

let company: Awaited<ReturnType<typeof makeCompany>>
beforeAll(async () => {
  company = await makeCompany()
  signedIn.member = company.owner
})
const request = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3000/api/${path}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', ...headers } })

test('no action stumbles over an empty body or something that is no form', async () => {
  expect(handlers.length).toBeGreaterThan(50)
  for (const { name, handler } of handlers)
    for (const input of [null, undefined, 5, 'x', [], { settings: null, was: null }].slice(0, /disconnectGoogle|stopSharingBusy/.test(name) ? 4 : undefined)) expect([name, input, await handler(input, randomUUID())]).toMatchObject([name, input, { ok: false, error: 'invalid' }])
  const empty = await act(request('actions/settings/saveSettings', '', { 'idempotency-key': randomUUID(), 'x-build': process.env.BUILD! }), { params: Promise.resolve({ area: 'settings', name: 'saveSettings' }) })
  expect(await empty.json()).toMatchObject({ ok: false, error: expect.stringMatching(/invalid|app_updated/) })
})

test('characters the database cannot hold, in an id, a zone or a key', async () => {
  for (const name of ['tryConfirmAction', 'confirmEventAction', 'tryCancelAction', 'cancelEventAction', 'restoreEventAction', 'saveNotesAction'])
    expect([name, await answer(`events/${name}`, { eventId: 'a\0b', version: 1, allowed: [], notes: '' })]).toEqual([name, 'invalid'])
  const event = await company.event()
  const shift = await company.shift(event)
  expect(await answer('event-crew/allowOverlap', { eventId: event.id, shiftId: shift.id, employeeId: company.owner.employeeId, key: '\0' })).not.toBe('unexpected')
  expect((await savePush(request('push', { endpoint: 'https://web.push.apple.com/1', keys: { p256dh: 'a\0', auth: 'b' } }), undefined)).status).toBe(400)
  for (const [path, body] of [['sign-in/email', { email: 'x\0@demo.example', password: 'p' }], ['request-password-reset', { email: 'x\0@demo.example' }], ['reset-password', { token: '\0', newPassword: 'a-long-password' }]] as const)
    expect([path, (await signIn(request(`auth/${path}`, body))).status]).toEqual([path, expect.toSatisfy((status: number) => status >= 400 && status < 500)])
  expect(await resetLinkWorks('\0')).toBe(false)
})

test('years and zones that do not exist', async () => {
  const event = { name: 'Concert', place: 'Hall', address: '', notes: '', timeZone: 'Europe/Skopje', start: { local: '2027-05-01T20:00' }, end: { local: '2027-05-01T23:00' }, gearOut: null, gearBack: null }
  const at = (local: string) => answer('events/createEventAction', { ...event, start: { local } })
  expect(await at('0000-01-01T00:00')).toBe('invalid')
  expect(await at('9999-12-31T23:59')).toBe('time_far_off')
  expect(await at('2027-13-45T99:99')).toBe('invalid')
  for (const timeZone of ['a\0b', '', 'Nowhere/Land', 'x'.repeat(10_000)]) expect([timeZone, await answer('events/createEventAction', { ...event, timeZone })]).toEqual([timeZone, 'invalid'])
})
