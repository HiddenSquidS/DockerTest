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
      <DropdownMenu.Trigger ref={button} aria-label={label} className="grid size-11 shrink-0 place-items-center rounded-control text-congo hover:bg-congo-pale data-[state=open]:bg-congo-pale">
        <Ellipsis aria-hidden className="size-5" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-40 min-w-56 rounded-control border border-field bg-paper p-1"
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
              className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-3 outline-none data-highlighted:bg-congo-pale [&_svg]:size-5', danger && 'text-stop data-highlighted:bg-stop-pale')}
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
