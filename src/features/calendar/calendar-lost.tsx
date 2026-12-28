import { getTranslations } from 'next-intl/server'
import { ButtonLink } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import type { Member } from '@/lib/permissions'
import { calendarState } from './queries'

/** Above "My shifts": whoever looks into their own calendar would otherwise not learn that it has stopped. */
export async function CalendarLost({ member }: { member: Member }) {
  if ((await calendarState(member, 'personal'))?.trouble !== 'refused') return null
  const t = await getTranslations('google.calendar')
  return <Notice tone="warn" className="mb-4" title={t('lost')} action={<ButtonLink variant="secondary" size="small" href="/profile#calendar">{t('lostLink')}</ButtonLink>}>{t('lostText')}</Notice>
}
