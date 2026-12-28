'use client'
import NextLink, { useLinkStatus } from 'next/link'
import { useTranslations } from 'next-intl'
import type { ComponentProps } from 'react'
import { createPortal } from 'react-dom'

/** Next's Link that shows a moving bar at the top of the screen while the next page is on its way. */
export default function Link({ children, ...props }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink {...props}>
      {children}
      <Loading />
    </NextLink>
  )
}

function Loading() {
  const t = useTranslations('common')
  const { pending } = useLinkStatus()
  if (!pending) return null
  return createPortal(
    <div role="progressbar" aria-label={t('loading')} className="fixed inset-x-0 top-0 z-50 h-1 animate-late overflow-hidden bg-congo-pale">
      <div className="h-full w-1/3 animate-pass bg-wait motion-reduce:w-full motion-reduce:animate-none" />
    </div>,
    document.body,
  )
}
