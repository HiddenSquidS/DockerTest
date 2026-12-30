import { Plus } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page'
import { NoTeam } from '@/features/events/no-team'
import { AttentionList } from '@/features/attention/list'
import { FirstSteps } from '@/features/home/first-steps'
import { NextEvents } from '@/features/home/next-events'
import { getSetup } from '@/features/home/queries'
import { managerPage } from '@/lib/session'
import { formatDay } from '@/lib/time'

export default async function HomePage({ searchParams }: { searchParams: Promise<{ attention?: string }> }) {
  const member = await managerPage()
  const { attention } = await searchParams
  const common = await getTranslations('common')
  const t = await getTranslations('crew.home')
  const setup = await getSetup(member)
  return (
    <>
      <PageHeader title={common('nav.home')} actions={setup.anyEvent && <ButtonLink href="/events/new"><Plus aria-hidden />{t('plan')}</ButtonLink>}>
        {formatDay(new Date(), setup.timeZone)}
      </PageHeader>
      {member.onlyTeams?.length === 0 ? (
        <NoTeam />
      ) : setup.anyEvent ? (
        <div className="grid gap-6">
          <AttentionList member={member} all={attention === 'all'} />
          <NextEvents member={member} timeZone={setup.timeZone} />
        </div>
      ) : (
        <FirstSteps items={setup.items} people={setup.people} />
      )}
    </>
  )
}
