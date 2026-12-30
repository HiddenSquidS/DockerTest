'use client'
import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Dialog as Radix } from 'radix-ui'
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react'
import { cn } from '@/lib/cn'
import { focusNearest, placesAround } from '../focus'
import { askToClose, isUnsaved, Window } from '../leave'
import { Button } from './button'

/**
 * Slides up from the bottom on phones, centred on larger screens. Focus and Escape are handled by Radix. Once something
 * was typed or chosen, a tap beside it no longer closes it. Not counted: search fields, filters (role="search") and
 * lists whose rows are saved one by one (data-rows). Back on an Android phone closes it.
 * Escape, the cross and Back ask first while a form in it with useLeaveQuestion() holds something unsaved.
 */
export function Dialog({ open, onOpenChange, trigger, title, description, children, className }: {
  open?: boolean
  onOpenChange?: (open: boolean) => void
  trigger?: ReactNode
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  className?: string
}) {
  const t = useTranslations('common')
  const opener = useRef<{ element: Element | null; places: Element[] }>({ element: null, places: [] })
  const changed = useRef(false)
  const closer = useRef<HTMLButtonElement>(null)
  const id = useId()
  const change = (next: boolean) => (!next && isUnsaved(id) ? askToClose(() => onOpenChange?.(false)) : onOpenChange?.(next))
  return (
    <Radix.Root open={open} onOpenChange={change}>
      {trigger && <Radix.Trigger asChild>{trigger}</Radix.Trigger>}
      <Radix.Portal>
        <Radix.Overlay className="fixed inset-0 z-40 bg-ink/25 backdrop-blur-xs" />
        <Radix.Content
          // Focus starts on the field marked data-autofocus, else on the dialog itself, and goes back to where it was.
          // (Never React's autoFocus for what a dialog opens with: it moves the focus before this can see where it was.)
          onOpenAutoFocus={(e) => {
            const element = document.activeElement
            opener.current = { element, places: element ? placesAround(element) : [] }
            changed.current = false
            e.preventDefault()
            const dialog = e.currentTarget as HTMLElement
            ;(dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog).focus()
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            const { element, places } = opener.current
            if (element instanceof HTMLElement && element.isConnected && element !== document.body) element.focus()
            else focusNearest([...places, ...document.querySelectorAll('main')])
          }}
          onChange={(e) => {
            if (!(e.target as HTMLElement).closest('[type=search], [role=search], [data-rows]')) changed.current = true
          }}
          onInteractOutside={(e) => {
            if (changed.current || (e.target as Element).closest('[data-sonner-toaster]')) e.preventDefault()
          }}
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-sheet border-t border-line bg-paper p-5 shadow-float outline-none pb-[max(1.25rem,env(safe-area-inset-bottom))]',
            'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[min(36rem,calc(100vw-2rem))] sm:-translate-1/2 sm:rounded-sheet sm:border sm:p-6',
            className,
          )}
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div className="min-w-0 wrap-anywhere">
              <Radix.Title>{title}</Radix.Title>
              {description && <Radix.Description className="mt-0.5 text-soft">{description}</Radix.Description>}
            </div>
            <Radix.Close ref={closer} className="-mt-1.5 -mr-2 grid tap-icon shrink-0 place-items-center rounded-control text-soft hover:bg-floor hover:text-ink" aria-label={t('close')}>
              <X aria-hidden className="size-4" />
            </Radix.Close>
          </div>
          <Window value={id}>{children}</Window>
          <CloseOnBack button={closer} />
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}

let handledBack = false

/**
 * The browser itself hands Back to the newest open CloseWatcher, without an entry in the history that could get in the way
 * of other pages. iPhones have no Back button, and no CloseWatcher. Escape stays with Radix.
 */
function CloseOnBack({ button }: { button: RefObject<HTMLButtonElement | null> }) {
  useEffect(() => {
    if (!window.CloseWatcher) return
    let watcher: CloseWatcher
    const watch = () => {
      watcher = new CloseWatcher()
      watcher.onclose = () => {
        watch() // each can be used once, and the dialog may stay open
        // Watchers created without user activation (e.g. a confirmation dialog opened by Back) are grouped and fire
        // together on the next Back press; only the topmost open dialog should handle it.
        if (handledBack) return
        const dialogs = document.querySelectorAll('[role="dialog"]')
        const ours = button.current?.closest('[role="dialog"]')
        if (!ours || dialogs[dialogs.length - 1] !== ours) return
        handledBack = true
        queueMicrotask(() => {
          handledBack = false
        })
        button.current?.click()
      }
    }
    watch()
    return () => watcher.destroy()
  }, [button])
  return null
}

/** The row of buttons at the end of a form or dialog: the action first, then the way out. */
export const Actions = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn('mt-6 flex flex-col gap-2 sm:flex-row', className)}>{children}</div>
)

/** Asks before something that is hard to undo. The button names the action ("Cancel event"), never "OK". */
export function ConfirmDialog({ open, onOpenChange, title, children, confirm, onConfirm, busy, danger = true }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  children?: ReactNode
  confirm: ReactNode
  onConfirm: () => void
  busy?: boolean
  danger?: boolean
}) {
  const t = useTranslations('common')
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title}>
      {children}
      <Actions>
        <Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={onConfirm}>{confirm}</Button>
        <Button variant="quiet" onClick={() => onOpenChange(false)}>{t('keep')}</Button>
      </Actions>
    </Dialog>
  )
}
