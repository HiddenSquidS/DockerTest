import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { PageHeader, Panel } from '@/components/ui/page'
import { NewPerson } from '@/features/people/new-person'
import { companyCountry } from '@/features/people/queries'
import { offeredTeams } from '@/features/teams/load'
import { seesAll } from '@/lib/permissions'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('people.form'))('newTitle') }
}

export default async function NewPersonPage() {
  const member = await managerPage()
  if (member.onlyTeams?.length === 0) redirect('/people') // says there why nobody can be added
  const t = await getTranslations('people')
  const [country, teams] = await Promise.all([companyCountry(member), offeredTeams(member)])
  return (
    <div className="max-w-xl">
      <PageHeader title={t('form.newTitle')} back={{ href: '/people', label: t('title') }} />
      <Panel><NewPerson canSetRole={member.role === 'owner'} country={country} teams={teams} limited={!seesAll(member)} /></Panel>
    </div>
  )
}
