import { getCountryCallingCode } from 'libphonenumber-js'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { PageHeader, Panel } from '@/components/ui/page'
import { getSettings } from '@/features/settings/service'
import { SettingsForm } from '@/features/settings/settings-form'
import { formatPhone } from '@/lib/phone'
import { managerPage } from '@/lib/session'
import { smsIsOn } from '@/lib/sms'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('people.settings'))('title') }
}

const countryNames = new Intl.DisplayNames('en', { type: 'region' })

export default async function SettingsPage() {
  const member = await managerPage()
  if (member.role !== 'owner') redirect('/')
  const { company, timeZones, countries } = await getSettings(member)
  const t = await getTranslations('people.settings')
  return (
    <>
      <PageHeader title={t('title')}>{t('intro')}</PageHeader>
      <Panel>
        <SettingsForm
          values={{
            name: company.name, timeZone: company.timeZone, prepMinutes: company.defaultPrepMinutes, returnMinutes: company.defaultReturnMinutes, urgentHours: company.urgentNoticeHours,
            country: company.country, contactPhone: formatPhone(company.contactPhone), contactEmail: company.contactEmail ?? '',
          }}
          smsOn={smsIsOn()}
          timeZones={timeZones}
          countries={countries.map((code) => ({ code, label: `${countryNames.of(code)} (+${getCountryCallingCode(code)})` })).sort((a, b) => a.label.localeCompare(b.label))}
        />
      </Panel>
    </>
  )
}
