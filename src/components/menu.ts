import { isLeader, isManager, type Member } from '@/lib/permissions'

/** Names of the text in common.nav */
export type MenuKey = keyof typeof addresses
export const addresses = { home: '/', events: '/events', inventory: '/inventory', people: '/people', me: '/me', team: '/team', settings: '/settings', profile: '/profile' }

/** What the menu shows: `main` in the rail and the tabs, `side` below it or at the top. The pages check the rights themselves. */
export function menuOf(member: Pick<Member, 'role' | 'leads'>): { main: MenuKey[]; side: MenuKey[] } {
  if (isManager(member)) return { main: ['home', 'events', 'inventory', 'people', 'me'], side: member.role === 'owner' ? ['settings', 'profile'] : ['profile'] }
  return { main: isLeader(member) ? ['me', 'team', 'profile'] : ['me', 'profile'], side: [] }
}
