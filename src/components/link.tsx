'use client'
import NextLink, { useLinkStatus } from 'next/link'
import type { ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import { Loading } from './loading'

/** Next's Link that says so while the next page is on its way. */
export default function Link({ children, ...props }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink {...props}>
      {children}
      <Pending />
    </NextLink>
  )
}

// Outside the link, whose name must not change.
const Pending = () => useLinkStatus().pending && createPortal(<Loading />, document.body)
