import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { Notice } from '@/components/ui/feedback'
import { CalendarLost } from '@/features/calendar/calendar-lost'
import { Live } from '@/features/me/live'
import { MyShifts } from '@/features/me/my-shifts'
import { PushInvitation } from '@/features/me/push-panel'
import { myEvents } from '@/features/me/queries'
import { env } from '@/lib/env'
import { memberPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('me'))('title') }
}

export default async function MyShiftsPage({ searchParams }: { searchParams: Promise<{ gone?: string }> }) {
  const member = await memberPage()
  const [{ events, savedAt }, { gone }, t] = [await myEvents(member), await searchParams, await getTranslations('me')]
  return (
    <div className="max-w-2xl">
      <Live savedAt={savedAt} />
      {gone && <Notice className="mb-4">{t('gone')}</Notice>}
      <CalendarLost member={member} />
      <MyShifts events={events} now={Date.parse(savedAt)} />
      <PushInvitation vapidKey={env('VAPID_PUBLIC_KEY')} />
    </div>
  )
}
