import { Plus } from 'lucide-react'
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { ButtonLink } from '@/components/ui/button'
import { Empty } from '@/components/ui/feedback'
import { PageHeader, Panel } from '@/components/ui/page'
import { CategoriesDialog } from '@/features/inventory/categories-dialog'
import { Filters } from '@/features/inventory/filters'
import { ItemList } from '@/features/inventory/item-list'
import { listCategories, listItems, PAGE_SIZE } from '@/features/inventory/queries'
import { itemFilterSchema, type ItemFilter } from '@/features/inventory/schemas'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('inventory'))('title') }
}

function Nothing({ filter, t }: { filter: ItemFilter; t: Awaited<ReturnType<typeof getTranslations<'inventory'>>> }) {
  if (filter.q || filter.group || filter.category || filter.status) return <Empty title={t('list.noMatchTitle')}>{t('list.noMatchText')}</Empty>
  if (filter.archived) return <Empty title={t('list.noArchivedTitle')}>{t('list.noArchivedText')}</Empty>
  return <Empty title={t('list.emptyTitle')} action={<ButtonLink href="/inventory/new"><Plus aria-hidden />{t('list.new')}</ButtonLink>}>{t('list.emptyText')}</Empty>
}

export default async function InventoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await managerPage()
  const params = await searchParams
  const filter = itemFilterSchema.parse(params)
  const [t, categories, { items, total, page, pages }] = await Promise.all([getTranslations('inventory'), listCategories(member), listItems(member, filter)])
  const at = (n: number) => ({ pathname: '/inventory', query: { ...params, page: n } })
  return (
    <>
      <PageHeader title={t('title')} actions={<><CategoriesDialog categories={categories} /><ButtonLink href="/inventory/new"><Plus aria-hidden />{t('list.new')}</ButtonLink></>} />
      <Filters categories={categories} />
      <p role="status" className={total ? 'mb-2 text-soft' : 'sr-only'}>{t('list.count', { count: total })}</p>
      {total ? <Panel className="overflow-hidden p-0 sm:p-0"><ItemList items={items} /></Panel> : <Nothing filter={filter} t={t} />}
      {pages > 1 && (
        <nav aria-label={t('list.pages')} className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="num text-soft">{t('list.range', { from: (page - 1) * PAGE_SIZE + 1, to: (page - 1) * PAGE_SIZE + items.length, total })}</p>
          <div className="flex gap-2">
            {page > 1 && <ButtonLink variant="secondary" href={at(page - 1)}>{t('list.previous')}</ButtonLink>}
            {page < pages && <ButtonLink variant="secondary" href={at(page + 1)}>{t('list.next')}</ButtonLink>}
          </div>
        </nav>
      )}
    </>
  )
}
