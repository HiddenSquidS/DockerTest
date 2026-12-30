import { CalendarDays, CircleUser, ClipboardCheck, House, Package, Settings, Users, UsersRound } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { DeviceSync } from '@/features/me/device-sync'
import { env } from '@/lib/env'
import type { Member } from '@/lib/permissions'
import { KeepFocus } from './focus'
import { Mark } from './logo'
import { addresses, menuOf, type MenuKey } from './menu'
import { NavLinks, type NavItem } from './nav-links'

const icons: Record<MenuKey, ReactNode> = {
  home: <House />, events: <CalendarDays />, inventory: <Package />, people: <Users />, me: <ClipboardCheck />, team: <UsersRound />, settings: <Settings />, profile: <CircleUser />,
}

/** Frame of every signed-in page: a rail on the left on wide screens, tabs at the bottom on phones. */
export async function Shell({ member, children }: { member: Member; children: ReactNode }) {
  const t = await getTranslations('common')
  const items = (keys: MenuKey[]): NavItem[] => keys.map((key) => ({ href: addresses[key], label: t(`nav.${key}`), icon: icons[key] }))
  const menu = menuOf(member)
  const [main, side] = [items(menu.main), items(menu.side)]
  return (
    <div className="min-h-dvh rail:grid rail:grid-cols-[15rem_1fr]">
      <DeviceSync person={member.employeeId} vapidKey={env('VAPID_PUBLIC_KEY')} />
      <KeepFocus />
      <a href="#content" className="sr-only z-50 bg-paper p-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">{t('skipToContent')}</a>
      <header className="border-b border-line bg-paper rail:sticky rail:top-0 rail:flex rail:h-dvh rail:flex-col rail:border-r rail:border-b-0 rail:bg-floor rail:p-3">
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
      <main id="content" tabIndex={-1} className="mx-auto w-full max-w-6xl px-[min(1rem,5vw)] pt-5 pb-28 outline-none print:pb-0 sm:px-6 lg:px-8 lg:pt-8 lg:pb-16">{children}</main>
      <div className="fixed inset-x-0 bottom-0 z-30 print:hidden border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
        <NavLinks items={main} look="tabs" label={t('nav.label')} />
      </div>
    </div>
  )
}
