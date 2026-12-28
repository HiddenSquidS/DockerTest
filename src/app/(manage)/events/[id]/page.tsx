import { GearSection } from '@/features/event-gear/section'
import { managerPage } from '@/lib/session'

// Stand-in for developing the equipment section; the real event page replaces this file.
export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const member = await managerPage()
  return <GearSection member={member} eventId={(await params).id} />
}
