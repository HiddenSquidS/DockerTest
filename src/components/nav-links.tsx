'use client'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import Link from './link'

export type NavItem = { href: string; label: string; icon: ReactNode }

const looks = {
  rail: { nav: 'hidden lg:block', item: '', list: 'grid gap-0.5', link: 'flex tap items-center gap-2.5 rounded-control px-2.5 text-sm font-medium text-soft hover:bg-line/60 hover:text-ink [&_svg]:size-4', on: 'bg-blue-pale text-blue-deep hover:bg-blue-pale hover:text-blue-deep' },
  // With very large letters the words stand in two rows, without icons.
  tabs: { nav: '@container', list: 'flex @max-[17rem]:flex-wrap @max-[17rem]:justify-center', item: 'flex-1 @max-[17rem]:flex-none', link: 'flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-medium text-soft [&_svg]:size-5 @max-[17rem]:min-h-11 @max-[17rem]:px-1.5 @max-[17rem]:[&_svg]:hidden', on: 'text-blue' },
  icons: { nav: '', item: '', list: 'flex', link: 'grid size-11 place-items-center rounded-control text-soft [&_svg]:size-5 [&>span]:sr-only', on: 'text-blue' },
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
            <li key={item.href} className={l.item}>
              <Link href={item.href} aria-current={active ? 'page' : undefined} className={cn(l.link, active && l.on)}>
                {item.icon}
                <span>{item.label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
