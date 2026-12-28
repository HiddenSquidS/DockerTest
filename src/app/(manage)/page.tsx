import { getTranslations } from 'next-intl/server'
import { PageHeader } from '@/components/ui/page'
import { managerPage } from '@/lib/session'

export default async function HomePage() {
  await managerPage()
  const t = await getTranslations('common')
  return <PageHeader title={t('nav.home')} />
}
