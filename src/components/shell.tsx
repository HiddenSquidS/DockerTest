import { CalendarDays, CircleUser, ClipboardCheck, House, Package, Settings, Users } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { DeviceSync } from '@/features/me/device-sync'
import { env } from '@/lib/env'
import { isManager, type Member } from '@/lib/permissions'
import { KeepFocus } from './focus'
import { Mark } from './logo'
import { NavLinks, type NavItem } from './nav-links'

/** Frame of every signed-in page: a rail on the left on wide screens, tabs at the bottom on phones. */
export async function Shell({ member, children }: { member: Member; children: React.ReactNode }) {
  const t = await getTranslations('common')
  const manager = isManager(member)
  const main: NavItem[] = manager
    ? [
        { href: '/', label: t('nav.home'), icon: <House /> },
        { href: '/events', label: t('nav.events'), icon: <CalendarDays /> },
        { href: '/inventory', label: t('nav.inventory'), icon: <Package /> },
        { href: '/people', label: t('nav.people'), icon: <Users /> },
        { href: '/me', label: t('nav.me'), icon: <ClipboardCheck /> },
      ]
    : [
        { href: '/me', label: t('nav.me'), icon: <ClipboardCheck /> },
        { href: '/profile', label: t('nav.profile'), icon: <CircleUser /> },
      ]
  const side: NavItem[] = [
    ...(member.role === 'owner' ? [{ href: '/settings', label: t('nav.settings'), icon: <Settings /> }] : []),
    ...(manager ? [{ href: '/profile', label: t('nav.profile'), icon: <CircleUser /> }] : []),
  ]
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <DeviceSync person={member.employeeId} vapidKey={env('VAPID_PUBLIC_KEY')} />
      <KeepFocus />
      <a href="#content" className="sr-only z-50 bg-paper p-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">{t('skipToContent')}</a>
      <header className="border-b border-line bg-paper lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:border-r lg:border-b-0 lg:bg-floor lg:p-3">
        <div className="flex min-h-14 items-center justify-between gap-3 px-4 pt-[env(safe-area-inset-top)] lg:mb-4 lg:px-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Mark className="size-6 shrink-0" />
            <span className="truncate font-semibold">{member.companyName}</span>
          </div>
          {side.length > 0 && <div className="flex lg:hidden"><NavLinks items={side} look="icons" label={t('more')} /></div>}
        </div>
        <NavLinks items={main} look="rail" label={t('nav.label')} />
        {side.length > 0 && <div className="mt-auto hidden lg:block"><NavLinks items={side} look="rail" label={t('more')} /></div>}
      </header>
      <main id="content" tabIndex={-1} className="mx-auto w-full max-w-6xl px-4 pt-5 pb-28 outline-none sm:px-6 lg:px-8 lg:pt-8 lg:pb-16">{children}</main>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
        <NavLinks items={main} look="tabs" label={t('nav.label')} />
      </div>
    </div>
  )
}
