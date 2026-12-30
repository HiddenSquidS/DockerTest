import { eq, sql } from 'drizzle-orm'
import { getCountries } from 'libphonenumber-js'
import type { z } from 'zod'
import { companies } from '@/db/schema'
import { takeTurn } from '@/db/turn'
import { rows, withCompany } from '@/db/with-company'
import { timeZones } from '@/features/events/service'
import { AppError } from '@/lib/errors'
import { requireOwner, type Member } from '@/lib/permissions'
import { normalizePhone } from '@/lib/phone'
import { requireUnchanged } from '@/lib/unchanged'
import type { SavedSettings, saveSettingsSchema } from './schemas'

export const settingsOf = (c: typeof companies.$inferSelect): SavedSettings => ({
  name: c.name, timeZone: c.timeZone, prepMinutes: c.defaultPrepMinutes, returnMinutes: c.defaultReturnMinutes, urgentHours: c.urgentNoticeHours,
  country: c.country, contactPhone: c.contactPhone, contactEmail: c.contactEmail,
})

export async function getSettings(member: Member) {
  requireOwner(member)
  const [company] = await withCompany(member.companyId, member.userId, (tx) => tx.select().from(companies))
  const zones = await timeZones(member)
  const zone = company!.timeZone // perhaps saved under an old name that the list leaves out
  return { settings: settingsOf(company!), timeZones: zones.includes(zone) ? zones : [zone, ...zones], countries: getCountries() }
}

/**
 * The new times and hours count from now on: existing events and messages keep theirs, and so do saved phone numbers.
 * Returns what is saved now: the `was` of the next save.
 */
export async function saveSettings(member: Member, { was, settings: input }: z.output<typeof saveSettingsSchema>): Promise<SavedSettings> {
  requireOwner(member)
  if (!getCountries().some((c) => c === input.country)) throw new AppError('invalid')
  return withCompany(member.companyId, member.userId, async (tx) => {
    await takeTurn(tx, member)
    const [before] = await tx.select().from(companies)
    requireUnchanged(was, settingsOf(before!))
    const [zone] = await rows<{ ok: boolean }>(tx, sql`select app.is_time_zone(${input.timeZone}) as ok`)
    if (!zone!.ok) throw new AppError('invalid')
    const [after] = await tx.update(companies).set({
      name: input.name,
      timeZone: input.timeZone,
      defaultPrepMinutes: input.prepMinutes,
      defaultReturnMinutes: input.returnMinutes,
      urgentNoticeHours: input.urgentHours,
      country: input.country,
      contactPhone: normalizePhone(input.contactPhone, input.country)!,
      contactEmail: input.contactEmail.toLowerCase() || null,
    }).where(eq(companies.id, member.companyId)).returning()
    return settingsOf(after!)
  })
}
