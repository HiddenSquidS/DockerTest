'use client'
import NextLink, { useLinkStatus } from 'next/link'
import { useRef, type ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import { askToLeave, isUnsaved } from './leave'
import { Loading } from './loading'

type Props = Omit<ComponentProps<typeof NextLink>, 'ref'>

/** Next's Link that says so while the next page is on its way, and asks first if a form on this one would lose something. */
export default function Link({ children, onNavigate, ...props }: Props) {
  const link = useRef<HTMLAnchorElement>(null)
  const ask: Props['onNavigate'] = (e) => {
    if (!isUnsaved()) return onNavigate?.(e)
    e.preventDefault()
    askToLeave(() => link.current?.click())
  }
  return (
    <NextLink ref={link} {...props} onNavigate={ask}>
      {children}
      <Pending />
    </NextLink>
  )
}

// Outside the link, whose name must not change.
const Pending = () => useLinkStatus().pending && createPortal(<Loading />, document.body)
