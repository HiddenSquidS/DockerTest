'use client'
import { Ellipsis } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useRef, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

export type MenuAction = { icon: ReactNode; label: string; danger?: boolean; onSelect: () => void }

/** The actions of a row behind one button. Arrow keys and Escape are handled by Radix. */
export function Menu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const button = useRef<HTMLButtonElement>(null)
  const chosen = useRef<(() => void) | null>(null)
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger ref={button} aria-label={label} className="grid tap-icon shrink-0 place-items-center rounded-control text-soft hover:bg-floor hover:text-ink data-[state=open]:bg-floor">
        <Ellipsis aria-hidden className="size-4" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-40 min-w-52 rounded-panel border border-line bg-paper p-1 shadow-float"
          onCloseAutoFocus={(e) => {
            // Runs the action once the button has the focus again, so that a dialog can give it back later.
            e.preventDefault()
            button.current?.focus()
            chosen.current?.()
            chosen.current = null
          }}
        >
          {actions.map(({ icon, label, danger, onSelect }) => (
            <DropdownMenu.Item
              key={label}
              onSelect={() => { chosen.current = onSelect }}
              className={cn('flex tap cursor-pointer items-center gap-2.5 rounded-control px-3 outline-none data-highlighted:bg-floor [&_svg]:size-4', danger && 'text-stop-ink data-highlighted:bg-stop-pale')}
            >
              {icon}
              {label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
