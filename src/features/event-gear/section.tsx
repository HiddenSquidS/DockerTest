import { getTranslations } from 'next-intl/server'
import { Empty } from '@/components/ui/feedback'
import { Panel, SectionHeader } from '@/components/ui/page'
import { withCompany } from '@/db/with-company'
import { eventNow } from '@/features/events/edit-event'
import { requireManager, type Member } from '@/lib/permissions'
import { formatRange } from '@/lib/time'
import { GearRow } from './gear-row'
import { stopsConfirming } from './groups'
import { Picker } from './picker'
import { eventGear, gearClashes } from './queries'

/** What the parts of the gear list need to know about their event. `now`: when the page was made. */
export type EventInfo = { id: string; timeZone: string; confirmed: boolean; gearOutAt: Date; gearBackAt: Date; now: Date }

/** The gear part of the event page. Reads its own data. */
export async function GearSection({ member, eventId }: { member: Member; eventId: string }) {
  requireManager(member)
  const t = await getTranslations('gear')
  const { event: row, editable, groups, clashes } = await withCompany(member.companyId, member.userId, async (tx) => {
    const event = await eventNow(tx, member, eventId)
    const editable = event.status !== 'cancelled' && event.closes_at > new Date()
    const clashes = editable && !event.called_off_at ? await gearClashes(tx, member, eventId) : []
    // A plan cannot take gear that is reserved for a confirmed event. The plan's own page says who has it.
    return { event, editable, groups: await eventGear(tx, eventId), clashes: event.status === 'confirmed' ? clashes.filter(stopsConfirming) : clashes }
  })
  const event: EventInfo = { id: eventId, timeZone: row.time_zone, confirmed: row.status === 'confirmed', gearOutAt: row.gear_out_at, gearBackAt: row.gear_back_at, now: new Date() }
  const onEvent = Object.fromEntries(groups.map((group) => [group.itemId, group.lines.reduce((sum, line) => sum + (line.backAt > event.now ? line.quantity : 0), 0)]))

  return (
    <Panel id="gear" aria-labelledby="equipment" className="scroll-mt-4">
      <SectionHeader title={<span id="equipment">{t('title')}</span>} actions={editable && <Picker event={event} onEvent={onEvent} />}>
        {t(groups.some((group) => group.lines.some((line) => line.ownTimes)) ? 'eventTimesMostly' : 'eventTimes', { times: formatRange(event.gearOutAt, event.gearBackAt, event.timeZone) })}
      </SectionHeader>
      {groups.length > 0 ? (
        <div className="@container">
          <ul className="grid grid-cols-[auto_1fr_auto] divide-y divide-line border-t border-line">
            {groups.map((group) => {
              const ids = new Set(group.lines.map((line) => line.id))
              return <GearRow key={group.itemId} group={group} clashes={clashes.filter((c) => ids.has(c.lineId))} event={event} editable={editable} />
            })}
          </ul>
        </div>
      ) : editable ? (
        <Empty title={t('empty.title')}>{t('empty.text')}</Empty>
      ) : (
        <p className="text-soft">{t('empty.readOnly')}</p>
      )}
    </Panel>
  )
}
