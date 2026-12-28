import { eq, sql } from 'drizzle-orm'
import { describe, expect, test, vi } from 'vitest'
import { POST } from '@/app/api/auth/[...all]/route'
import { saveEvent } from '@/db/save-event'
import { employees, events, notifications, pushSubscriptions, shiftAssignments } from '@/db/schema'
import { publicQuery, rows } from '@/db/with-company'
import { editEvent } from '@/features/events/edit-event'
import { acceptInvitation, findInvitation, invitePerson, revokeInvitation } from '@/features/people/invitations'
import { getPerson, listPeople } from '@/features/people/queries'
import { createPerson, deactivatePerson, editPerson, reactivatePerson } from '@/features/people/service'
import { createLogin } from '@/lib/create-login'
import { toAppError } from '@/lib/errors'
import { log } from '@/lib/log'
import { sendMail } from '@/lib/mail'
import type { Role } from '@/lib/permissions'
import { memberOf } from '@/lib/session'
import { makeCompany } from './world'

vi.mock('@/lib/mail', async (original) => ({ ...(await original<typeof import('@/lib/mail')>()), sendMail: vi.fn(async () => ({})) }))
const mail = vi.mocked(sendMail)

type Company = Awaited<ReturnType<typeof makeCompany>>
const password = 'a long enough password'
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => toAppError(e).code)
const input = (over: Partial<Parameters<typeof createPerson>[1]> = {}) => ({ fullName: 'Nina New', role: 'employee' as Role, email: '', phone: '', notes: '', ...over })
const editInput = (p: { id: string; fullName: string; role: Role; email: string | null; phone: string | null }, over = {}) => ({ id: p.id, ...input({ fullName: p.fullName, role: p.role, email: p.email ?? '', phone: p.phone ?? '' }), ...over })
const post = (path: string, body: object, cookie = '') =>
  POST(new Request(`http://localhost:3000/api/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', cookie }, body: JSON.stringify(body) }))
const signIn = (email: string, pw = password) => post('sign-in/email', { email, password: pw })
const sessionsOf = async (userId: string) => (await publicQuery((tx) => rows(tx, sql`select id from auth.sessions where user_id = ${userId}`))).length
const loginsOf = (email: string) => publicQuery((tx) => rows<{ id: string }>(tx, sql`select id from auth.users where lower(email) = lower(${email})`))
const tokenIn = (link: string) => link.split('/invite/')[1]!

/** A person of this company who signs in with `password` */
async function signedUp(a: Company, over: Parameters<Company['person']>[0] = {}) {
  const person = await a.person(over)
  const userId = await createLogin({ email: person.email!, name: person.fullName, password })
  await a.run((tx) => tx.update(employees).set({ userId }).where(eq(employees.id, person.id)))
  return { ...person, email: person.email!, userId, member: (await memberOf(userId))! }
}
const assign = (a: Company, shift: { id: string; eventId: string }, employeeId: string) =>
  a.run((tx) => saveEvent(tx, shift.eventId, () => tx.insert(shiftAssignments).values({ companyId: a.companyId, eventId: shift.eventId, shiftId: shift.id, employeeId, assignedBy: a.owner.employeeId })))
const setStatus = (a: Company, eventId: string, status: 'tentative' | 'confirmed' | 'cancelled') =>
  a.run((tx) => saveEvent(tx, eventId, () => tx.update(events).set({ status }).where(eq(events.id, eventId))))
const answers = async (a: Company, employeeId: string) =>
  Object.fromEntries((await a.run((tx) => tx.select().from(shiftAssignments).where(eq(shiftAssignments.employeeId, employeeId)))).map((r) => [r.shiftId, r]))

describe('who may change whom', () => {
  test('managers handle employees, owners everyone, employees nobody', async () => {
    const a = await makeCompany()
    const manager = (await a.person({ role: 'manager' })).member
    const employee = (await a.person()).member
    const make = (who: typeof manager, role: Role) => codeOf(createPerson(who, input({ role })))
    expect([await make(a.owner, 'owner'), await make(a.owner, 'manager'), await make(a.owner, 'employee')]).toEqual(['ok', 'ok', 'ok'])
    expect([await make(manager, 'owner'), await make(manager, 'manager'), await make(manager, 'employee')]).toEqual(['forbidden', 'forbidden', 'ok'])
    expect(await make(employee, 'employee')).toBe('forbidden')

    const actions = (who: typeof manager, p: Awaited<ReturnType<Company['person']>>) =>
      Promise.all([
        codeOf(editPerson(who, editInput(p))), codeOf(invitePerson(who, { id: p.id, by: 'link' })), codeOf(revokeInvitation(who, { id: p.id })),
        codeOf(deactivatePerson(who, { id: p.id, shiftIds: [] })), codeOf(reactivatePerson(who, { id: p.id })),
      ])
    const [colleague, worker] = [await a.person({ role: 'manager' }), await a.person()]
    expect(await actions(manager, colleague)).toEqual(Array(5).fill('forbidden'))
    expect(await actions(employee, worker)).toEqual(Array(5).fill('forbidden'))
    expect(await codeOf(editPerson(manager, editInput(worker, { fullName: 'Renamed' })))).toBe('ok')
    expect(await codeOf(editPerson(manager, editInput(worker, { role: 'manager' })))).toBe('forbidden')
    expect(await codeOf(editPerson(a.owner, editInput(worker, { role: 'manager' })))).toBe('ok')
    expect([await codeOf(listPeople(employee)), await codeOf(getPerson(employee, employee.employeeId))]).toEqual(['forbidden', 'forbidden'])
  })

  test("another company's people do not exist", async () => {
    const [a, b] = [await makeCompany('A'), await makeCompany('B')]
    const theirs = await b.person({ fullName: 'Only in B' })
    const all = [
      editPerson(a.owner, editInput(theirs)), invitePerson(a.owner, { id: theirs.id, by: 'link' }), revokeInvitation(a.owner, { id: theirs.id }),
      deactivatePerson(a.owner, { id: theirs.id, shiftIds: [] }), reactivatePerson(a.owner, { id: theirs.id }), getPerson(a.owner, theirs.id), getPerson(a.owner, 'not-an-id'),
    ]
    expect(await Promise.all(all.map(codeOf))).toEqual(Array(all.length).fill('not_found'))
    expect((await listPeople(a.owner)).map((p) => p.name)).not.toContain('Only in B')
  })
})

describe('details', () => {
  test('phone numbers become international with the country of the company; nonsense is refused', async () => {
    const a = await makeCompany()
    const { id } = await createPerson(a.owner, input({ phone: '070 123 456', email: 'Nina@Example.com ' .trim(), notes: 'Drives the van' }))
    expect(await getPerson(a.owner, id)).toMatchObject({ phone: '+38970123456', email: 'nina@example.com', notes: 'Drives the van', login: 'none', inactive: false })
    expect(await codeOf(createPerson(a.owner, input({ phone: '12' })))).toBe('phone_invalid')
    await editPerson(a.owner, { id, ...input() })
    expect(await getPerson(a.owner, id)).toMatchObject({ phone: null, email: null, notes: null })
  })

  test('the list knows how far everyone is with signing in', async () => {
    const a = await makeCompany()
    const [invited, expired] = [await a.person({ fullName: 'Invited' }), await a.person({ fullName: 'Expired' })]
    await a.person({ fullName: 'Nobody', email: null })
    await invitePerson(a.owner, { id: invited.id, by: 'link' })
    await invitePerson(a.owner, { id: expired.id, by: 'link' })
    await a.run((tx) => tx.execute(sql`update invitations set expires_at = now() - interval '1 minute' where employee_id = ${expired.id}`))
    expect(Object.fromEntries((await listPeople(a.owner)).map((p) => [p.name, p.login]))).toEqual({ Invited: 'invited', Expired: 'expired', Nobody: 'none', 'Olga Owner': 'active' })
  })

  test('the person page lists shifts that have not ended, with their answers', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const [past, soon] = [await a.event({ inHours: -30, hours: 4 }), await a.event({ inHours: 30 })]
    const [over, ahead] = [await a.shift(past), await a.shift(soon, { name: 'Show' })]
    await assign(a, over, p.id)
    await assign(a, ahead, p.id)
    expect((await getPerson(a.owner, p.id)).shifts).toMatchObject([{ name: 'Show', event_id: soon.id, event_status: 'tentative', answer: 'notAsked' }])
    await setStatus(a, soon.id, 'confirmed')
    expect((await getPerson(a.owner, p.id)).shifts).toMatchObject([{ event_status: 'confirmed', answer: 'pending' }])
  })
})

describe('invitations', () => {
  test('email: says who invites and how to stop SMS, and carries the link', async () => {
    const a = await makeCompany('Vardar & Sons')
    const p = await a.person()
    mail.mockClear()
    vi.stubEnv('SMS_PROVIDER', 'live')
    const { link, sent } = await invitePerson(a.owner, { id: p.id, by: 'email' })
    vi.unstubAllEnvs()
    expect([sent, link]).toEqual([true, expect.stringMatching(/^http:\/\/localhost:3000\/invite\/[\w-]{43}$/)])
    expect(mail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: p.email, subject: 'Vardar & Sons invites you to Backline' }))
    expect(mail.mock.calls[0]![0].text).toContain(link)
    expect(mail.mock.calls[0]![0].text).toMatch(/SMS to the phone number.*remove the number in Profile[^]*\n\nQuestions\? Call Vardar & Sons: \+389 70 \d{3} \d{3}$/)
    const stored = await a.run((tx) => rows<{ row: string }>(tx, sql`select i::text as row from invitations i where employee_id = ${p.id}`))
    expect(stored).toHaveLength(1)
    expect(stored[0]!.row).not.toContain(tokenIn(link))
  })

  test('email while SMS is off: no word about SMS', async () => {
    const a = await makeCompany()
    vi.stubEnv('SMS_PROVIDER', 'off')
    for (const phone of ['+38970555111', null]) {
      mail.mockClear()
      await invitePerson(a.owner, { id: (await a.person({ phone })).id, by: 'email' })
      expect(mail.mock.calls[0]![0].text).not.toMatch(/SMS|Profile/)
    }
    vi.unstubAllEnvs()
  })

  test('a failed email still gives a link that works', async () => {
    const a = await makeCompany()
    const p = await a.person()
    mail.mockRejectedValueOnce(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }))
    const { link, sent } = await invitePerson(a.owner, { id: p.id, by: 'email' })
    expect(sent).toBe(false)
    expect(await findInvitation(tokenIn(link))).toMatchObject({ full_name: 'Petar Person' })
  })

  test('needs an email address, an active person, and nobody signed up yet', async () => {
    const a = await makeCompany()
    const [noEmail, inactive] = [await a.person({ email: null }), await a.person({ deactivatedAt: new Date() })]
    const codes = [noEmail.id, inactive.id, a.owner.employeeId].map((id) => codeOf(invitePerson(a.owner, { id, by: 'link' })))
    expect(await Promise.all(codes)).toEqual(['email_needed', 'employee_inactive', 'reload'])
  })

  test('accepting links the login to the person, once, and it can sign in', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
    expect(await codeOf(acceptInvitation({ token, password: 'too short' }))).toBe('password_short')
    await acceptInvitation({ token, password })
    expect((await signIn(p.email!)).status).toBe(200)
    expect(await getPerson(a.owner, p.id)).toMatchObject({ login: 'active', login_email: p.email })
    expect(await codeOf(acceptInvitation({ token, password }))).toBe('invitation_invalid')
  })

  test('an old, cancelled, expired or unknown link does not work, nor one of a changed address or role or a deactivated person', async () => {
    const a = await makeCompany()
    const link = async (then: (p: Awaited<ReturnType<Company['person']>>) => Promise<unknown>) => {
      const p = await a.person()
      const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
      await then(p)
      return codeOf(acceptInvitation({ token, password }))
    }
    const results = [
      await link((p) => invitePerson(a.owner, { id: p.id, by: 'link' })),
      await link((p) => revokeInvitation(a.owner, { id: p.id })),
      await link((p) => a.run((tx) => tx.execute(sql`update invitations set expires_at = now() where employee_id = ${p.id}`))),
      await link((p) => editPerson(a.owner, editInput(p, { email: `new-${p.id}@example.com` }))),
      await link((p) => editPerson(a.owner, editInput(p, { role: 'owner' }))),
      await link((p) => deactivatePerson(a.owner, { id: p.id, shiftIds: [] })),
      await codeOf(acceptInvitation({ token: 'made-up', password })),
    ]
    expect(results).toEqual(Array(7).fill('invitation_invalid'))
    expect(await link((p) => editPerson(a.owner, editInput(p, { fullName: 'Same address' })))).toBe('ok')
  })

  test('links last 7 days', async () => {
    const a = await makeCompany()
    const p = await a.person()
    await invitePerson(a.owner, { id: p.id, by: 'link' })
    const { invited_at, invitation_expires_at } = await getPerson(a.owner, p.id)
    expect(invitation_expires_at!.getTime() - invited_at!.getTime()).toBe(7 * 24 * 3_600_000)
  })

  test('two managers invite at the same moment: one open link is left', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const made = await Promise.all(Array.from({ length: 5 }, () => invitePerson(a.owner, { id: p.id, by: 'link' })))
    const working = (await Promise.all(made.map((m) => findInvitation(tokenIn(m.link))))).filter(Boolean)
    expect(working).toHaveLength(1)
  })

  test('an address that already has a login is refused, and that login keeps working', async () => {
    const [a, b] = [await makeCompany(), await makeCompany()]
    const p = await b.person({ email: a.email })
    const token = tokenIn((await invitePerson(b.owner, { id: p.id, by: 'link' })).link)
    expect(await codeOf(acceptInvitation({ token, password }))).toBe('email_in_use')
    expect((await signIn(a.email, a.password)).status).toBe(200)
  })

  test('a login left over from a failed attempt is replaced', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
    const leftOver = await createLogin({ email: p.email!, name: 'x', password: 'forgotten password' })
    expect((await signIn(p.email!, 'forgotten password')).status).toBe(403) // no person, no access
    await acceptInvitation({ token, password })
    expect((await loginsOf(p.email!)).map((l) => l.id)).not.toContain(leftOver)
    expect((await signIn(p.email!)).status).toBe(200)
  })

  test.each([['nothing yet', false], ['a login left over', true]])('clicks at the same moment end with one working login (%s)', async (_, leftOver) => {
    const a = await makeCompany()
    for (let round = 0; round < 4; round++) {
      const p = await a.person()
      const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
      if (leftOver) await createLogin({ email: p.email!, name: 'x', password })
      const clicks = [0, 0, 40, 90].map(async (delay) => {
        await new Promise((r) => setTimeout(r, delay))
        return codeOf(acceptInvitation({ token, password }))
      })
      expect((await Promise.all(clicks)).sort()).toEqual(['invitation_invalid', 'invitation_invalid', 'invitation_invalid', 'ok'])
      expect(await loginsOf(p.email!)).toHaveLength(1)
      expect((await signIn(p.email!)).status).toBe(200)
      expect(await getPerson(a.owner, p.id)).toMatchObject({ login: 'active' })
    }
  })
})

describe('deactivating (BR-12)', () => {
  test('declines shifts that have not ended as this manager, on every kind of event, and leaves worked ones', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const manager = (await a.person({ role: 'manager' })).member
    const shifts = {
      past: await a.shift(await a.event({ inHours: -50 })),
      running: await a.shift(await a.event({ inHours: -2, hours: 6 })),
      confirmed: await a.shift(await a.event({ inHours: 50 })),
      tentative: await a.shift(await a.event({ inHours: 80 })),
      cancelled: await a.shift(await a.event({ inHours: 90 })),
    }
    for (const s of Object.values(shifts)) await assign(a, s, p.id)
    for (const s of [shifts.past, shifts.running, shifts.confirmed, shifts.cancelled]) await setStatus(a, s.eventId, 'confirmed')
    await a.run((tx) => tx.update(shiftAssignments).set({ response: 'accepted', respondedAt: new Date(), respondedBy: p.id }).where(eq(shiftAssignments.shiftId, shifts.confirmed.id)))
    await setStatus(a, shifts.cancelled.eventId, 'cancelled')
    const messages = () => a.run((tx) => tx.$count(notifications))
    const before = await messages()

    // Only what the manager has seen may be declined.
    const shown = (await getPerson(a.owner, p.id)).shifts.map((s) => s.id)
    expect(new Set(shown)).toEqual(new Set([shifts.running.id, shifts.confirmed.id, shifts.tentative.id, shifts.cancelled.id]))
    expect(await codeOf(deactivatePerson(manager, { id: p.id, shiftIds: shown.slice(1) }))).toBe('reload')
    expect((await answers(a, p.id))[shifts.confirmed.id]).toMatchObject({ response: 'accepted' })

    await deactivatePerson(manager, { id: p.id, shiftIds: shown })
    const now = await answers(a, p.id)
    for (const id of shown) expect(now[id]).toMatchObject({ response: 'declined', respondedBy: manager.employeeId })
    expect(now[shifts.past.id]).toMatchObject({ response: 'pending', respondedBy: null })
    expect(await messages()).toBe(before)

    await reactivatePerson(manager, { id: p.id })
    expect((await answers(a, p.id))[shifts.confirmed.id]).toMatchObject({ response: 'declined' })
    expect((await getPerson(a.owner, p.id)).inactive).toBe(false)
  })

  test('sessions and devices end at once, and signing in is refused until reactivated', async () => {
    const a = await makeCompany()
    const p = await signedUp(a)
    await signIn(p.email)
    await a.run((tx) => tx.insert(pushSubscriptions).values({ companyId: a.companyId, employeeId: p.id, endpoint: `https://push.example/${p.id}`, p256dh: 'x', auth: 'x' }))
    expect(await sessionsOf(p.userId)).toBe(1)
    await deactivatePerson(a.owner, { id: p.id, shiftIds: [] })
    expect([await sessionsOf(p.userId), await memberOf(p.userId), await a.run((tx) => tx.$count(pushSubscriptions))]).toEqual([0, null, 0])
    const refused = await signIn(p.email)
    expect([refused.status, await refused.json(), refused.headers.get('set-cookie'), await sessionsOf(p.userId)]).toEqual([403, { code: 'NO_ACCESS' }, null, 0])
    await reactivatePerson(a.owner, { id: p.id })
    expect((await signIn(p.email)).status).toBe(200)
  })

  test('the last active owner who can sign in stays', async () => {
    const a = await makeCompany()
    await a.person({ role: 'owner' }) // has no login, so does not count
    const me = { id: a.owner.employeeId, fullName: 'Olga Owner', role: 'owner' as Role, email: a.email, phone: null }
    expect(await getPerson(a.owner, me.id)).toMatchObject({ only_owner: true })
    expect(await codeOf(deactivatePerson(a.owner, { id: me.id, shiftIds: [] }))).toBe('last_owner')
    expect(await codeOf(editPerson(a.owner, editInput(me, { role: 'manager' })))).toBe('last_owner')
    await signedUp(a, { role: 'owner' })
    expect(await codeOf(editPerson(a.owner, editInput(me, { role: 'manager' })))).toBe('ok')
  })

  test('two owners remove each other at the same moment: one stays', async () => {
    const a = await makeCompany()
    const b = await signedUp(a, { role: 'owner' })
    const results = await Promise.all([
      codeOf(deactivatePerson(a.owner, { id: b.id, shiftIds: [] })),
      codeOf(editPerson(b.member, { id: a.owner.employeeId, ...input({ fullName: 'Olga Owner', role: 'manager', email: a.email }) })),
    ])
    expect(results.sort()).toEqual(['last_owner', 'ok'])
  })

  test('assigned to a shift at the same moment: never active on a shift nobody saw', async () => {
    const a = await makeCompany()
    for (let i = 0; i < 6; i++) {
      const p = await a.person()
      const event = await a.event({ inHours: 40 + i })
      const shift = await a.shift(event)
      await setStatus(a, event.id, 'confirmed')
      const assigning = editEvent(a.owner, event.id, async (tx) => {
        const [now] = await tx.select().from(employees).where(eq(employees.id, p.id))
        if (!now!.deactivatedAt) await tx.insert(shiftAssignments).values({ companyId: a.companyId, eventId: event.id, shiftId: shift.id, employeeId: p.id })
      })
      const [result] = await Promise.all([codeOf(deactivatePerson(a.owner, { id: p.id, shiftIds: [] })), assigning])
      const assigned = Boolean((await answers(a, p.id))[shift.id])
      expect([result, assigned]).toEqual(result === 'ok' ? ['ok', false] : ['reload', true])
    }
  })
})

describe('forgotten password (FR-ACC-4)', () => {
  async function resetToken(email: string) {
    mail.mockClear()
    expect((await post('request-password-reset', { email })).status).toBe(200)
    await vi.waitFor(() => expect(mail).toHaveBeenCalled())
    expect(mail.mock.calls[0]![0].to).toBe(email)
    return /reset-password\?token=(\S+)/.exec(mail.mock.calls[0]![0].text)![1]!
  }
  const reset = (token: string, newPassword: string) => post('reset-password', { token, newPassword })

  test('the answer is the same whether or not there is a login, and does not wait for the email', async () => {
    const a = await makeCompany()
    mail.mockImplementationOnce(() => new Promise(() => {})) // a mail server that never answers
    const [known, unknown] = [await post('request-password-reset', { email: a.email }), await post('request-password-reset', { email: `no-${a.email}` })]
    expect([known.status, await known.text()]).toEqual([unknown.status, await unknown.text()])
  })

  test('ends all sessions, removes devices and unlocks the account; the link works once', async () => {
    const a = await makeCompany()
    const p = await signedUp(a)
    await signIn(p.email)
    await signIn(p.email)
    await a.run((tx) => tx.insert(pushSubscriptions).values({ companyId: a.companyId, employeeId: p.id, endpoint: `https://push.example/${p.id}`, p256dh: 'x', auth: 'x' }))
    for (let i = 0; i < 11; i++) await signIn(p.email, 'wrong password!')
    expect((await signIn(p.email)).status).toBe(429)

    const token = await resetToken(p.email)
    expect((await reset(token, 'short')).status).toBe(400)
    const both = await Promise.all([reset(token, 'my new password 1'), reset(token, 'my new password 1')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 400])
    expect(await sessionsOf(p.userId)).toBe(0)
    expect(await a.run((tx) => tx.$count(pushSubscriptions))).toBe(0)
    expect((await signIn(p.email, 'my new password 1')).status).toBe(200)
    expect((await signIn(p.email)).status).toBe(401)
    expect((await reset(token, 'another password 2')).status).toBe(400)
  })

  test('a new password ends the other open links of this person, and nobody else\'s', async () => {
    const [a, b] = [await makeCompany(), await makeCompany()]
    const [first, second, theirs] = [await resetToken(a.email), await resetToken(a.email), await resetToken(b.email)]
    expect((await reset(first, 'my new password 1')).status).toBe(200)
    expect((await reset(second, 'another password 2')).status).toBe(400)
    expect((await reset(theirs, 'their new password')).status).toBe(200)
  })

  test('an email that cannot be sent leaves its code in the log, not the address', async () => {
    const a = await makeCompany()
    const logged = vi.spyOn(log, 'error')
    mail.mockRejectedValueOnce(Object.assign(new Error(`535 no login for ${a.email}`), { code: 'EAUTH', responseCode: 535 }))
    expect((await post('request-password-reset', { email: a.email })).status).toBe(200)
    await vi.waitFor(() => expect(logged).toHaveBeenCalled())
    expect(logged.mock.calls).toEqual([[{ code: 'email_535' }, 'password reset email not sent']])
    logged.mockRestore()
  })

  test('the link ends after 1 hour', async () => {
    const a = await makeCompany()
    const token = await resetToken(a.email)
    const id = sql`identifier = ${`reset-password:${token}`}`
    const [row] = await publicQuery((tx) => rows<{ minutes: number }>(tx, sql`select round(extract(epoch from expires_at - now()) / 60)::int as minutes from auth.verifications where ${id}`))
    expect(row!.minutes).toBe(60)
    await publicQuery((tx) => tx.execute(sql`update auth.verifications set expires_at = now() - interval '1 second' where ${id}`))
    expect((await reset(token, 'my new password 1')).status).toBe(400)
    expect((await signIn(a.email, a.password)).status).toBe(200)
  })
})

