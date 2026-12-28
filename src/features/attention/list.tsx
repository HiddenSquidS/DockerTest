import type { Member } from '@/lib/permissions'

/** "Needs attention" (FR-EVT-7): for one event, or for all open events on the home page. Reads its own data. */
export async function AttentionList(_props: { member: Member; eventId?: string }) {
  return null
}
