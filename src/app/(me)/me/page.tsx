import { getTranslations } from 'next-intl/server'
import { PageHeader } from '@/components/ui/page'
import { memberPage } from '@/lib/session'

export default async function MyShiftsPage() {
  await memberPage()
  const t = await getTranslations('common')
  return <PageHeader title={t('nav.me')} />
}
