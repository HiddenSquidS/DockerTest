import { useTranslations } from 'next-intl'
import { Fragment } from 'react'
import { LinkedText } from '@/components/linked-text'
import { MapLink } from '@/components/map-link'
import { Notice } from '@/components/ui/feedback'
import { PageHeader, Panel } from '@/components/ui/page'
import { ZoneNote } from '@/components/zone-note'
import { cn } from '@/lib/cn'
import { formatDateTime, formatRange } from '@/lib/time'
import { AnswerButtons } from './answer-buttons'
import { CallLink } from './call-link'
import { AnswerTag, AskedAgain, tape } from './shift-parts'
import type { Company, EventShift, MyAnswer, MyEvent } from './types'

/** One event as its crew sees it. `saved`: shown from the copy on this device, so nothing can be answered. */
export function EventView({ event, company, now, saved = false }: { event: MyEvent; company: Company; now: number; saved?: boolean }) {
  const t = useTranslations('me')
  const zone = event.timeZone
  const at = (iso: string) => formatDateTime(new Date(iso), zone)
  const range = (from: string, to: string) => formatRange(new Date(from), new Date(to), zone)
  const mine = event.shifts.filter((s): s is EventShift & { mine: MyAnswer } => s.mine !== null)

  return (
    <>
      <PageHeader back={{ href: '/me', label: t('event.back') }} title={event.name}>
        <p>{range(event.startsAt, event.endsAt)}</p>
        <ZoneNote timeZone={zone} at={new Date(event.startsAt)} />
      </PageHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {event.cancelled && <Notice tone="error" title={t('event.cancelled')}>{t('event.cancelledText')}</Notice>}

        <section aria-labelledby="mine">
          <h2 id="mine" className="sr-only">{t('event.mine')}</h2>
          <ul className="overflow-hidden rounded-panel border border-line bg-paper">
            {mine.map((s) => {
              const over = Date.parse(s.endsAt) <= now
              return (
                <li key={s.id} className={cn('grid gap-3 border-l-4 py-4 pr-4 pl-3 sm:pr-6 sm:pl-4 not-first:border-t not-first:border-t-line', tape(s.mine, event.cancelled))}>
                  <div>
                    <p className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 text-lg font-medium">{s.name}</span>
                      <AnswerTag mine={s.mine} cancelled={event.cancelled} />
                    </p>
                    <p className="num text-lg font-semibold">{range(s.startsAt, s.endsAt)}</p>
                    {s.mine.duty && <p className="text-soft">{t('duty', { duty: s.mine.duty })}</p>}
                  </div>
                  <AskedAgain mine={s.mine} event={event} />
                  {over ? <p className="text-soft">{t('event.over')}</p> : !event.cancelled && <AnswerButtons shift={s} answer={s.mine.answer} event={event} saved={saved} />}
                </li>
              )
            })}
          </ul>
        </section>

        <Panel>
          <h2 className="mb-3">{t('event.whereWhen')}</h2>
          <p className="font-medium wrap-anywhere">{event.place}</p>
          {event.address && <p className="wrap-anywhere text-soft">{event.address}</p>}
          <MapLink address={[event.place, event.address].filter(Boolean).join(', ')}>{t('event.map')}</MapLink>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1 [&_dd]:tabular-nums [&_dd]:font-medium [&_dt]:text-soft">
            <dt>{t('event.eventTime')}</dt><dd>{range(event.startsAt, event.endsAt)}</dd>
            <dt>{t('event.gearOut')}</dt><dd>{at(event.gearOutAt)}</dd>
            <dt>{t('event.gearBack')}</dt><dd>{at(event.gearBackAt)}</dd>
          </dl>
          {event.notes && (
            <>
              <h3 className="mt-5">{t('event.notes')}</h3>
              <p className="wrap-anywhere whitespace-pre-line"><LinkedText text={event.notes} /></p>
            </>
          )}
          <p className="mt-3 border-t border-line pt-2"><CallLink company={company} /></p>
        </Panel>

        <Panel>
          <h2>{t('event.crew')}</h2>
          <ul className="divide-y divide-line">
            {event.shifts.map((s) => (
              <li key={s.id} className="py-3 last:pb-0">
                <p className="font-medium wrap-anywhere">{s.name}</p>
                <p className="num text-soft">{range(s.startsAt, s.endsAt)}</p>
                {s.crew.length ? (
                  <ul className="mt-1">
                    {s.crew.map((p, i) => (
                      <li key={i} className="flex justify-between gap-4">
                        <span className={cn('min-w-0 wrap-anywhere', p.me && 'font-medium')}>{p.me ? t('event.you', { name: p.name }) : p.name}</span>
                        {p.duty && <span className="min-w-0 text-right wrap-anywhere text-soft">{p.duty}</span>}
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-1 text-soft">{t('event.nobody')}</p>}
              </li>
            ))}
          </ul>
        </Panel>

        <Panel>
          <h2>{t('event.gear')}</h2>
          {event.gear.length ? (
            <ul className="mt-1 divide-y divide-line">
              {event.gear.map((g, i) => (
                <li key={i} className="grid grid-cols-[minmax(3rem,auto)_1fr] gap-x-2 py-2.5 last:pb-0">
                  <span className="num font-semibold">{t('event.quantity', { count: g.quantity })}</span>
                  <span className="min-w-0 wrap-anywhere">
                    {g.item}
                    {g.labels.length > 0 && <span className="num block text-sm text-soft">{g.labels.map((label, i) => <Fragment key={label}>{i > 0 && ', '}<span className="inline-block max-w-full">{label}</span></Fragment>)}</span>}
                    {g.ownTimes && <span className="num mt-1 inline-block rounded-full bg-blue-pale px-2 py-0.5 text-sm">{t('event.ownTimes', { out: at(g.gearOutAt), back: at(g.gearBackAt) })}</span>}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-soft">{t('event.noGear')}</p>}
        </Panel>
      </div>
    </>
  )
}
