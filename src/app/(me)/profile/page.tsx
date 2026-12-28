import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { PageHeader } from '@/components/ui/page'
import { InstallSteps } from '@/features/me/install'
import { DetailsForm, PasswordForm, SignOut } from '@/features/me/profile-forms'
import { PushSettings } from '@/features/me/push-panel'
import { myProfile } from '@/features/me/queries'
import { appUrl, env } from '@/lib/env'
import { memberPage } from '@/lib/session'
import { smsIsOn } from '@/lib/sms'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('me'))('profile.title') }
}

export default async function ProfilePage() {
  const member = await memberPage()
  const [profile, t, tc] = [await myProfile(member), await getTranslations('me'), await getTranslations('common')]
  const vapidKey = env('VAPID_PUBLIC_KEY')
  return (
    <div className="max-w-2xl">
      <PageHeader title={t('profile.title')}>{tc(`role.${member.role}`)}, {member.companyName}</PageHeader>
      <div className="grid gap-4">
        <DetailsForm profile={profile} isOwner={member.role === 'owner'} smsOn={smsIsOn()} />
        <PushSettings vapidKey={vapidKey} appName={tc('app')} />
        <InstallSteps address={appUrl()} />
        <PasswordForm signInEmail={profile.signInEmail} vapidKey={vapidKey} />
        <SignOut />
      </div>
    </div>
  )
}
