'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { LinkLoading } from '@/components/loading'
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
          <ul className="overflow-hidden rounded-panel bg-paper">
            {open.map((s) => (
              <li key={s.id} className={cn('grid gap-3 border-l-8 py-4 pr-4 pl-3 sm:pr-6 sm:pl-4 not-first:shadow-[inset_0_1px_var(--color-line)]', tape(s.mine, false))}>
                <div>
                  <p className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-condensed text-lg font-semibold">{heading(s)}</span>
                    {!needsAnswer(s) && <AnswerTag mine={s.mine} cancelled={false} />}
                  </p>
                  <p className="num font-condensed text-3xl leading-tight font-bold">{hours(s.startsAt, s.endsAt, s.event.timeZone)}</p>
                  <ZoneNote timeZone={s.event.timeZone} at={new Date(s.startsAt)} />
                </div>
                <AskedAgain mine={s.mine} event={s.event} />
                <Description shift={s} />
                <AnswerButtons shift={s} answer={s.mine.answer} timeZone={s.event.timeZone} saved={saved} onAnswered={() => setAnswered((ids) => [...ids, s.id])} />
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
                <ul className="overflow-hidden rounded-panel bg-paper">
                  {inDay.map((s) => (
                    <li key={s.id} className={cn('border-l-8 not-first:shadow-[inset_0_1px_var(--color-line)]', tape(s.mine, s.event.cancelled))}>
                      <Link href={`/me/events/${s.event.id}`} className="block py-3 pr-4 pl-3 sm:pr-6 sm:pl-4 hover:bg-congo-pale/40">
                        <span className="grid grid-cols-[1fr_auto] items-start gap-x-3">
                          <span className={cn('num font-condensed text-2xl leading-tight font-bold', (s.event.cancelled || s.mine.answer === 'declined') && 'text-soft')}>{hours(s.startsAt, s.endsAt, s.event.timeZone)}</span>
                          <AnswerTag mine={s.mine} cancelled={s.event.cancelled} />
                        </span>
                        <span className="block break-words"><NameAndDuty shift={s} /></span>
                        <span className="block text-soft break-words">{s.event.name}, {s.event.place}</span>
                        <LinkLoading />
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

const NameAndDuty = ({ shift: { name, mine } }: { shift: OwnShift }) => <><span className="font-semibold">{name}</span>{mine.duty && `, ${mine.duty}`}</>

function Description({ shift }: { shift: OwnShift }) {
  const { event } = shift
  return (
    <div className="break-words">
      <p><NameAndDuty shift={shift} /></p>
      <Link href={`/me/events/${event.id}`} className="-my-1 inline-flex min-h-11 items-center font-medium text-congo underline underline-offset-4">{event.name}, {event.place}<LinkLoading /></Link>
    </div>
  )
}
