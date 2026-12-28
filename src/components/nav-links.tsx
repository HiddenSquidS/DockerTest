'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { LinkLoading } from './loading'

export type NavItem = { href: string; label: string; icon: ReactNode }

const looks = {
  rail: { nav: 'hidden lg:block', list: 'grid gap-1', link: 'flex min-h-11 items-center gap-3 rounded-control px-3 font-medium hover:bg-white/10 [&_svg]:size-5', on: 'bg-white text-congo-deep hover:bg-white' },
  tabs: { nav: '', list: 'grid auto-cols-fr grid-flow-col', link: 'flex min-h-14 flex-col items-center justify-center gap-0.5 border-t-4 border-transparent text-sm font-medium text-white/80 [&_svg]:size-5', on: 'border-wait text-white' },
  icons: { nav: '', list: 'flex', link: 'grid size-11 place-items-center rounded-control [&_svg]:size-6 [&>span:not([role])]:sr-only', on: 'text-wait' },
}

export function NavLinks({ items, look, label }: { items: NavItem[]; look: keyof typeof looks; label: string }) {
  const path = usePathname()
  const l = looks[look]
  return (
    <nav aria-label={label} className={l.nav}>
      <ul className={l.list}>
        {items.map((item) => {
          const active = item.href === '/' ? path === '/' : path === item.href || path.startsWith(`${item.href}/`)
          return (
            <li key={item.href}>
              <Link href={item.href} aria-current={active ? 'page' : undefined} className={cn(l.link, active && l.on)}>
                {item.icon}
                <span>{item.label}</span>
                <LinkLoading />
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
