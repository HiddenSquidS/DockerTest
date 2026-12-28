import { getTranslations } from 'next-intl/server'
import { Empty } from '@/components/ui/feedback'

/** For a manager who is limited to teams and is in none: they see no events and cannot make any (BR-18). */
export async function NoTeam() {
  const t = await getTranslations('events.noTeam')
  return <Empty title={t('title')}>{t('text')}</Empty>
}
