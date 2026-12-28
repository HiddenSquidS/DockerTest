import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { PageHeader, Panel } from '@/components/ui/page'
import { NewItemForm } from '@/features/inventory/new-item-form'
import { listCategories } from '@/features/inventory/queries'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('inventory'))('form.newTitle') }
}

export default async function NewItemPage() {
  const member = await managerPage()
  const [t, categories] = await Promise.all([getTranslations('inventory'), listCategories(member)])
  return (
    <div className="max-w-2xl">
      <PageHeader title={t('form.newTitle')} back={{ href: '/inventory', label: t('title') }} />
      <Panel><NewItemForm categories={categories} /></Panel>
    </div>
  )
}
