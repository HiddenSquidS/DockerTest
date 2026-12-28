import { useTranslations } from 'next-intl'
import { Notice } from '@/components/ui/feedback'
import type { Told } from './edit-event'

/** Who gets a message, and whom the manager has to call because the app cannot reach them. `summary` gets the number of messages. */
export function TellNames({ told, summary }: { told: Told[]; summary: (count: number) => string }) {
  const t = useTranslations('events.told')
  const names = (people: Told[]) => people.map((p) => p.name).join(', ')
  const reached = told.filter((p) => p.reached)
  const sms = told.filter((p) => p.sms)
  const missed = told.filter((p) => !p.reached)
  return (
    <div className="grid gap-3">
      {(reached.length > 0 || !missed.length) && (
        <div>
          <p>{summary(reached.length)}</p>
          {reached.length > 0 && <p className="text-soft">{t('message', { names: names(reached) })}</p>}
          {sms.length > 0 && <p className="text-soft">{sms.length === reached.length ? t('sms') : t('smsTo', { names: names(sms) })}</p>}
        </div>
      )}
      {missed.length > 0 && (
        <Notice tone="warn" title={t('missed')}>
          <ul>
            {missed.map((p, i) => (
              <li key={i}>
                {p.name}: {p.notMine ? t('notMine') : p.phone ? <a href={`tel:${p.phone.number}`} className="num py-1 whitespace-nowrap underline underline-offset-2 pointer-coarse:inline-block pointer-coarse:py-2.5">{p.phone.text}</a> : t('noPhone')}
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  )
}
