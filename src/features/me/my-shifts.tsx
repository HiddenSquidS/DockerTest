'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import Link from '@/components/link'
import { Empty } from '@/components/ui/feedback'
import { PageHeader } from '@/components/ui/page'
import { ZoneNote } from '@/components/zone-note'
import { cn } from '@/lib/cn'
import { AnswerButtons } from './answer-buttons'
import { AnswerTag, AskedAgain, tape } from './shift-parts'
import { hours, relativeDay } from './times'
import { needsAnswer, ownShifts, type MyEvent, type OwnShift } from './types'
import { onReturn } from './use-online'

/** The home screen of the crew. `saved`: shown from the copy on this device, so nothing can be answered. */
export function MyShifts({ events, now, saved = false }: { events: MyEvent[]; now: number; saved?: boolean }) {
  const t = useTranslations('me')
  const shifts = ownShifts(events, now)
  // An entry answered here stays where it is until the person comes back: if the next one moved up at once, a second tap would answer that.
  const [answered, setAnswered] = useState<string[]>([])
  useEffect(() => onReturn(() => setAnswered([])), [])
  const onTop = (s: OwnShift) => needsAnswer(s) || (answered.includes(s.id) && !s.event.cancelled)
  const open = shifts.filter(onTop)
  const waiting = open.filter(needsAnswer).length
  const groups = new Map<string, OwnShift[]>()
  for (const s of shifts) if (!onTop(s)) groups.set(heading(s), [...(groups.get(heading(s)) ?? []), s])

  function heading({ startsAt, event }: OwnShift) {
    if (!event.cancelled && Date.parse(startsAt) <= now) return t('now')
    const { key, day } = relativeDay(startsAt, event.timeZone, now)
    return key ? t(key, { day }) : day
  }

  return (
    <>
      <PageHeader title={t('title')} />
      {!shifts.length && <Empty title={t('empty.title')}>{t('empty.text')}</Empty>}
      {open.length > 0 && (
        <section aria-labelledby="needs-answer" className="mb-8">
          <h2 id="needs-answer" className="mb-3">{waiting ? <>{t('needsAnswer')} <span className="num text-soft">({waiting})</span></> : t('allAnswered')}</h2>
          <ul className="overflow-hidden rounded-panel border border-line bg-paper">
            {open.map((s) => (
              <li key={s.id} className={cn('grid gap-3 border-l-4 py-4 pr-4 pl-3 sm:pr-6 sm:pl-4 not-first:border-t not-first:border-t-line', tape(s.mine, false))}>
                <div>
                  <p className="flex flex-wrap items-center justify-between gap-2">
                    <span className="tabular-nums font-medium">{heading(s)}</span>
                    {!needsAnswer(s) && <AnswerTag mine={s.mine} cancelled={false} />}
                  </p>
                  <p className="num text-2xl font-semibold">{hours(s.startsAt, s.endsAt, s.event.timeZone)}</p>
                  <ZoneNote timeZone={s.event.timeZone} at={new Date(s.startsAt)} />
                </div>
                <AskedAgain mine={s.mine} event={s.event} />
                <Description shift={s} />
                <AnswerButtons shift={s} answer={s.mine.answer} event={s.event} saved={saved} onAnswered={() => setAnswered((ids) => [...ids, s.id])} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {groups.size > 0 && (
        <section aria-labelledby="upcoming">
          <h2 id="upcoming" className="mb-3">{t('upcoming')}</h2>
          <div className="grid gap-4">
            {[...groups].map(([day, inDay]) => (
              <div key={day}>
                <h3 className="mb-1.5 text-lg">{day}</h3>
                <ul className="overflow-hidden rounded-panel border border-line bg-paper">
                  {inDay.map((s) => (
                    <li key={s.id} className={cn('border-l-4 not-first:border-t not-first:border-t-line', tape(s.mine, s.event.cancelled))}>
                      <Link href={`/me/events/${s.event.id}`} className="block py-3 pr-4 pl-3 sm:pr-6 sm:pl-4 hover:bg-floor">
                        <span className="flex flex-wrap items-start gap-x-3 gap-y-1">
                          <span className={cn('num min-w-[min(8rem,100%)] flex-1 text-lg font-semibold', (s.event.cancelled || s.mine.answer === 'declined') && 'text-soft')}>{hours(s.startsAt, s.endsAt, s.event.timeZone)}</span>
                          <AnswerTag mine={s.mine} cancelled={s.event.cancelled} />
                        </span>
                        <ZoneNote timeZone={s.event.timeZone} at={new Date(s.startsAt)} />
                        <span className="block wrap-anywhere"><NameAndDuty shift={s} /></span>
                        <span className="block text-soft wrap-anywhere">{s.event.name}, {s.event.place}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

const NameAndDuty = ({ shift: { name, mine } }: { shift: OwnShift }) => <><span className="font-medium">{name}</span>{mine.duty && `, ${mine.duty}`}</>

function Description({ shift }: { shift: OwnShift }) {
  const { event } = shift
  return (
    <div className="min-w-0 wrap-anywhere">
      <p><NameAndDuty shift={shift} /></p>
      <Link href={`/me/events/${event.id}`} className="-my-1 inline-flex tap items-center font-medium text-blue underline underline-offset-4">{event.name}, {event.place}</Link>
    </div>
  )
}
