import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { EventView } from '@/features/me/event-view'
import { Live } from '@/features/me/live'
import { myEvent } from '@/features/me/queries'
import { toAppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { memberPage } from '@/lib/session'

type Props = { params: Promise<{ id: string }> }

/** Links in old messages can lead to an event that is no longer theirs: then "My shifts" (FR-PWA-5), whatever the reason. */
const load = cache(async (member: Member, id: string) => {
  try {
    return await myEvent(member, id)
  } catch (error) {
    if (toAppError(error).code === 'not_found') redirect('/me?gone=1')
    throw error
  }
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await load(await memberPage(), (await params).id)).event.name }
}

export default async function MyEventPage({ params }: Props) {
  const { event, company, savedAt } = await load(await memberPage(), (await params).id)
  return (
    <div className="max-w-2xl">
      <Live savedAt={savedAt} />
      <EventView event={event} company={company} now={Date.parse(savedAt)} />
    </div>
  )
}
