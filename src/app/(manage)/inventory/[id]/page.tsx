import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { cache } from 'react'
import { Notice } from '@/components/ui/feedback'
import { PageHeader, Panel, SectionHeader } from '@/components/ui/page'
import { BookingList } from '@/features/inventory/booking-list'
import { groupBookings } from '@/features/inventory/bookings'
import { CountPanel } from '@/features/inventory/count'
import { ItemActions, RestoreButton } from '@/features/inventory/item-actions'
import { getItem, listCategories } from '@/features/inventory/queries'
import { UnitsPanel } from '@/features/inventory/units'
import { managerPage } from '@/lib/session'
import { formatDay } from '@/lib/time'

const load = cache(async (id: string) => {
  const member = await managerPage()
  return { item: (await getItem(member, id)) ?? notFound(), categories: await listCategories(member) }
})

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return { title: (await load((await params).id)).item.name }
}

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { item, categories } = await load((await params).id)
  const t = await getTranslations('inventory')
  const now = new Date()
  const facts = [[item.brand, item.model].filter(Boolean).join(' '), item.category, t(`group.${item.itemGroup}`)].filter(Boolean)
  return (
    <>
      <PageHeader title={item.name} back={{ href: '/inventory', label: t('title') }} actions={<ItemActions item={item} categories={categories} />}>
        <p>{facts.join(', ')}</p>
        {item.notes && <p className="mt-2 max-w-prose wrap-anywhere whitespace-pre-line text-ink">{item.notes}</p>}
      </PageHeader>
      {item.archivedAt && (
        <Notice title={t('item.archivedNotice')} action={<RestoreButton id={item.id} />} className="mb-6">
          {t('item.archivedText', { date: formatDay(item.archivedAt, item.timeZone) })}
        </Notice>
      )}
      {item.bookings.length > 0 && <a href="#bookings" className="mb-3 inline-flex tap items-center font-medium text-blue hover:underline xl:hidden">{t('bookings.jump', { count: groupBookings(item.bookings).length })}</a>}
      <div className="grid gap-6 grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_23rem]">
        {item.tracking === 'bulk' ? <CountPanel item={item} /> : <UnitsPanel item={item} now={now} />}
        <Panel id="bookings" className="scroll-mt-4 self-start">
          <SectionHeader title={t('bookings.title')}>{t('bookings.text')}</SectionHeader>
          {item.bookings.length ? <BookingList lines={item.bookings} now={now} /> : <p className="text-soft">{t('bookings.empty')}</p>}
        </Panel>
      </div>
    </>
  )
}
