import { TriangleAlert } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { Empty, Tag } from '@/components/ui/feedback'
import { Panel, SectionHeader } from '@/components/ui/page'
import { isManager, type Member } from '@/lib/permissions'
import { formatDateTime, formatRange } from '@/lib/time'
import { AddPeopleButton, AddPersonButton } from './assign-dialogs'
import { countCrew, CrewStrip } from './crew-strip'
import { FoldedList } from './folded-list'
import { overlapText } from './overlap-text'
import { AllowOverlapButton, PersonButton } from './person-dialog'
import { getCrew, type CrewMember, type CrewShift, type Undelivered } from './queries'
import { AddShiftButton, EditShiftButton, type CrewEvent } from './shift-dialog'

type T = Awaited<ReturnType<typeof getTranslations<'crew'>>>

const PEOPLE_AT_FIRST = 8
/** Rows that a long list shows only when asked for all: never someone who declined or is in two places at once */
const isFolded = (person: CrewMember, i: number) => i >= PEOPLE_AT_FIRST && person.response !== 'declined' && !person.overlaps.some((o) => !o.allowed)

/** The crew part of the event page. Reads its own data. A team leader plans their own people here, and nothing else (BR-19). */
export async function CrewSection({ member, eventId }: { member: Member; eventId: string }) {
  const t = await getTranslations('crew')
  const manager = isManager(member)
  const { event, calledOff, readOnly, shifts, candidates, teams } = await getCrew(member, eventId)
  const ahead = shifts.filter((s) => !s.over)
  const intro = readOnly ? t(`intro.${readOnly}`) : event.status === 'tentative' && shifts.length ? t('intro.tentative') : null
  return (
    <Panel id="crew" aria-labelledby="crew-title" className="scroll-mt-4">
      <SectionHeader
        title={<span id="crew-title">{t('title')}</span>}
        actions={!readOnly && shifts.length > 0 && (
          <>
            {ahead.length > 1 && <AddPersonButton event={event} shifts={ahead} candidates={candidates} />}
            {manager && !calledOff && <AddShiftButton event={event} first={false} />}
          </>
        )}
      >
        {intro}
      </SectionHeader>
      {!shifts.length && (readOnly || calledOff ? <p>{t('empty.readOnly')}</p> : !manager ? <Empty title={t('empty.title')}>{t('empty.leader')}</Empty> : <Empty title={t('empty.title')} action={<AddShiftButton event={event} first />}>{t('empty.text')}</Empty>)}
      <ul>
        {shifts.map((shift) => (
          <li key={shift.id} id={`shift-${shift.id}`} className="grid scroll-mt-4 gap-x-8 gap-y-3 border-t border-line py-5 last:pb-0 lg:grid-cols-[17rem_1fr]">
            <div>
              <h3 className="wrap-anywhere">{shift.name}{shift.over && <> <Tag className="align-middle">{t('shift.over')}</Tag></>}</h3>
              <p className="num">{formatRange(shift.startsAt, shift.endsAt, event.timeZone)}</p>
              {manager && (shift.startsAt < event.gearOutAt || shift.endsAt > event.gearBackAt) && (
                <p className="text-sm text-soft">{t('shift.outside', { range: formatRange(event.gearOutAt, event.gearBackAt, event.timeZone) })}</p>
              )}
              {shift.crew.length > 0 && <CrewStrip counts={countCrew(shift.crew)} t={t} className="mt-2" />}
              {!readOnly && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {!shift.over && <AddPeopleButton event={event} shift={shift} candidates={candidates} teams={teams} newPeople={manager} />}
                  {manager && <EditShiftButton event={event} shift={shift} />}
                </div>
              )}
            </div>
            {shift.crew.length ? (
              <FoldedList
                className="border-line max-lg:border-t [&>li]:border-line [&>li+li]:border-t"
                rows={shift.crew.map((person, i) => <PersonRow key={person.employeeId} t={t} event={event} shift={shift} person={person} readOnly={!!readOnly} folded={isFolded(person, i)} />)}
                folded={shift.crew.some(isFolded)}
              />
            ) : (
              <p className="text-soft lg:py-1">{t('shift.empty')}</p>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function PersonRow({ t, event, shift, person, readOnly, folded }: { t: T; event: CrewEvent; shift: CrewShift; person: CrewMember; readOnly: boolean; folded: boolean }) {
  const { overlaps, undelivered, ...plain } = person
  const { crew: _, ...times } = shift
  return (
    <li data-folded={folded || undefined} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-3 first:pt-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_auto] lg:first:pt-1">
      <div className="min-w-0">
        <p className="font-medium wrap-anywhere">{person.name}</p>
        {person.duty && <p className="text-sm wrap-anywhere text-soft">{person.duty}</p>}
        {!person.active && <p className="text-sm text-soft">{t('person.inactive')}</p>}
      </div>
      <Answer person={person} timeZone={event.timeZone} />
      {readOnly || !person.mine ? <span className="max-lg:hidden lg:w-22" /> : <div className="-mt-1 max-lg:col-start-2 max-lg:row-span-2 max-lg:row-start-1 lg:flex lg:w-22 lg:justify-end"><PersonButton event={event} shift={times} person={plain} /></div>}
      {undelivered.length > 0 && <p className="col-span-full text-sm text-soft">{undelivered.map((u) => undeliveredText(t, u)).join('. ')}.</p>}
      {overlaps.map((o) => (
        <div key={o.key} className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-wait-ink">
          <p className="flex min-w-0 items-start gap-2">
            <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0" />
            <span className="min-w-0">
              {t('overlap.mark', { other: overlapText(t, o) })}.
              {o.allowed && ` ${t('overlap.allowedBy', { name: o.allowed.by, at: formatDateTime(o.allowed.at, event.timeZone) })}.`}
            </span>
          </p>
          {!o.allowed && !readOnly && !shift.over && o.other.endsAt > new Date() && (
            <AllowOverlapButton name={person.name} overlap={{ key: o.key, eventId: event.id, shiftId: shift.id, employeeId: person.employeeId }} />
          )}
        </div>
      ))}
    </li>
  )
}

async function Answer({ person, timeZone }: { person: CrewMember; timeZone: string }) {
  const t = await getTranslations('crew.person')
  const common = await getTranslations('common.response')
  const at = (d: Date) => formatDateTime(d, timeZone)
  const line = (tag: ReactNode, text?: string) => (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 max-lg:col-start-1">
      {tag}
      {text && <span className="num text-soft">{text}</span>}
    </div>
  )
  if (person.response === 'pending') {
    if (!person.askedAt) return line(<Tag>{common('notAsked')}</Tag>)
    const key = person.askedBecause === 'restored' ? 'restored' : person.askedBecause === 'assigned' ? 'asked' : 'askedAgain'
    return line(
      <>
        <Tag look="wait">{common('pending')}</Tag>
        {person.askedBecause === 'times_changed' && <Tag look="wait">{t('timesChanged')}</Tag>}
      </>,
      t(key, { at: at(person.askedAt) }),
    )
  }
  const when = person.respondedAt ? at(person.respondedAt) : ''
  return line(
    <Tag look={person.response === 'accepted' ? 'go' : 'stop'}>{common(person.response)}</Tag>,
    person.recordedBy ? t('recorded', { at: when, name: person.recordedBy }) : when,
  )
}

export function undeliveredText(t: T, { channel, state, noAddress }: Undelivered) {
  if (state !== 'impossible') return t(`delivery.${state}`, { channel: t(`delivery.${channel}`) })
  if (!noAddress) return t('delivery.impossible', { channel: t(`delivery.${channel}`) })
  return t(({ email: 'delivery.noEmail', push: 'delivery.noPush', sms: 'delivery.noSms' } as const)[channel])
}
