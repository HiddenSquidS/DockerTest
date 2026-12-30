import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'
import { companies, employees } from '@/db/schema'
import { timeZones as zonesOfEvents } from '@/features/events/service'
import { settingsSchema } from '@/features/settings/schemas'
import { getSettings, saveSettings } from '@/features/settings/service'
import { toAppError } from '@/lib/errors'
import { makeCompany, saveSettingsNow } from './world'

const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => toAppError(e).code)
const settings = { name: 'New name', timeZone: 'Europe/Berlin', prepMinutes: 30, returnMinutes: 45, urgentHours: 0, country: 'DE', contactPhone: '030 1234567', contactEmail: 'Office@Example.com' }

test('only an owner reads or changes the settings', async () => {
  const a = await makeCompany()
  for (const role of ['manager', 'employee'] as const) {
    const { member } = await a.person({ role })
    expect([role, await codeOf(getSettings(member)), await codeOf(saveSettingsNow(member, settings))]).toEqual([role, 'forbidden', 'forbidden'])
  }
  await saveSettingsNow(a.owner, settings)
  expect((await getSettings(a.owner)).settings).toEqual({ ...settings, contactPhone: '+49301234567', contactEmail: 'office@example.com' })
})

test('changes this company only, and phone numbers already saved stay as they are', async () => {
  const [a, b] = [await makeCompany('A'), await makeCompany('B')]
  const p = await a.person({ phone: '+38970555111' })
  await saveSettingsNow(a.owner, { ...settings, contactPhone: '+389 70 123 456' })
  expect((await getSettings(a.owner)).settings.contactPhone).toBe('+38970123456')
  expect(await a.run((tx) => tx.select({ phone: employees.phone }).from(employees).where(eq(employees.id, p.id)))).toEqual([{ phone: '+38970555111' }])
  expect(await b.run((tx) => tx.select({ name: companies.name, country: companies.country }).from(companies))).toEqual([{ name: 'B', country: 'MK' }])
})

test('offers real time zones and refuses made-up values', async () => {
  const a = await makeCompany()
  const { timeZones, countries } = await getSettings(a.owner)
  expect(timeZones).toEqual(expect.arrayContaining(['UTC', 'Europe/Skopje', 'America/Argentina/Buenos_Aires']))
  expect(timeZones).toEqual(await zonesOfEvents(a.owner)) // one list for both
  expect(countries).toContain('MK')
  expect(await codeOf(saveSettingsNow(a.owner, { ...settings, timeZone: 'UTC+3' }))).toBe('invalid')
  expect(settingsSchema.safeParse({ ...settings, name: 'x'.repeat(121) }).error?.issues.map((i) => i.message)).toEqual(['tooLong:120'])
  expect(await codeOf(saveSettingsNow(a.owner, { ...settings, country: 'XX' }))).toBe('invalid')
  expect(await codeOf(saveSettingsNow(a.owner, { ...settings, contactPhone: '12' }))).toBe('phone_invalid')
  const wrong = { ...settings, name: ' ', prepMinutes: -1, returnMinutes: Number.NaN, urgentHours: 721, contactPhone: '', contactEmail: 'x' }
  expect(settingsSchema.safeParse(wrong).error!.issues.map((i) => i.path[0])).toEqual(['name', 'prepMinutes', 'returnMinutes', 'urgentHours', 'contactPhone', 'contactEmail'])
})

test('an older form does not put back what was saved meanwhile; saving twice in a row works', async () => {
  const a = await makeCompany()
  const { settings: was } = await getSettings(a.owner)
  const form = { ...was, contactEmail: '' }
  const saved = await saveSettings(a.owner, { was, settings: { ...form, contactPhone: '070 999 111' } })
  expect(await codeOf(saveSettings(a.owner, { was, settings: { ...form, prepMinutes: 60 } }))).toBe('reload')
  expect((await getSettings(a.owner)).settings).toEqual({ ...was, contactPhone: '+38970999111' })
  expect(await codeOf(saveSettings(a.owner, { was: saved, settings: { ...form, contactPhone: '070 999 111', prepMinutes: 60 } }))).toBe('ok')
  expect((await getSettings(a.owner)).settings).toEqual({ ...was, contactPhone: '+38970999111', prepMinutes: 60 })
})
