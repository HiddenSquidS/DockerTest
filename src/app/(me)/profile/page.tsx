import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { PageHeader } from '@/components/ui/page'
import { MyCalendar } from '@/features/calendar/calendar-panel'
import { calendarState } from '@/features/calendar/queries'
import { GoogleResult } from '@/features/google/google-result'
import { FirstPassword, GoogleLogin } from '@/features/google/login-panel'
import { waysToSignIn } from '@/features/google/service'
import { InstallSteps } from '@/features/me/install'
import { DetailsForm, PasswordForm, SignOut } from '@/features/me/profile-forms'
import { PushSettings } from '@/features/me/push-panel'
import { myProfile } from '@/features/me/queries'
import { googleIsOn } from '@/google/client'
import { appUrl, env } from '@/lib/env'
import { memberPage } from '@/lib/session'
import { smsIsOn } from '@/lib/sms'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('me'))('profile.title') }
}

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ google?: unknown }> }) {
  const member = await memberPage()
  const [profile, ways, calendar, t, tc] = [await myProfile(member), await waysToSignIn(member), await calendarState(member, 'personal'), await getTranslations('me'), await getTranslations('common')]
  const vapidKey = env('VAPID_PUBLIC_KEY')
  return (
    <div className="max-w-2xl">
      <PageHeader title={t('profile.title')}>{tc(`role.${member.role}`)}, {member.companyName}</PageHeader>
      <GoogleResult result={(await searchParams).google} className="mb-4" />
      <div className="grid gap-4">
        <DetailsForm profile={profile} isOwner={member.role === 'owner'} smsOn={smsIsOn()} />
        <PushSettings vapidKey={vapidKey} appName={tc('app')} />
        <InstallSteps address={appUrl()} />
        {(googleIsOn() || calendar) && <MyCalendar state={calendar} company={member.companyName} />}
        {googleIsOn() && <GoogleLogin ways={ways} vapidKey={vapidKey} />}
        {ways.password ? <PasswordForm signInEmail={profile.signInEmail} vapidKey={vapidKey} google={googleIsOn() && ways.google} /> : <FirstPassword email={profile.signInEmail} />}
        <SignOut />
      </div>
    </div>
  )
}
