import { AttentionList } from '@/features/attention/list'
import { CrewSection } from '@/features/event-crew/section'
import { managerPage } from '@/lib/session'

/** Stand-in to develop the crew part; the events area owns this page. */
export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const member = await managerPage()
  const { id } = await params
  return (
    <div className="grid gap-6">
      <AttentionList member={member} eventId={id} />
      <CrewSection member={member} eventId={id} />
    </div>
  )
}
