import { useTranslations } from 'next-intl'
import type { Told } from './edit-event'

/** Who gets a message, and by which ways. */
export function TellNames({ told }: { told: Told[] }) {
  const t = useTranslations('events.told')
  const names = (urgent: boolean) => told.filter((p) => p.urgent === urgent).map((p) => p.name).join(', ')
  const [all, two] = [names(true), names(false)]
  return (
    <>
      {all && <p className="text-soft">{t('byAll', { names: all })}</p>}
      {two && <p className="text-soft">{t('byTwo', { names: two })}</p>}
    </>
  )
}
