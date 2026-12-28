import { UserPlus } from 'lucide-react'
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page'
import { PeopleList } from '@/features/people/people-list'
import { listPeople } from '@/features/people/queries'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('people'))('title') }
}

export default async function PeoplePage() {
  const member = await managerPage()
  const t = await getTranslations('people')
  return (
    <>
      <PageHeader title={t('title')} actions={<ButtonLink href="/people/new"><UserPlus aria-hidden />{t('add')}</ButtonLink>} />
      <PeopleList people={await listPeople(member)} me={member.employeeId} />
    </>
  )
}
