'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useTransition } from 'react'
import { askToLeave, somethingTyped } from '@/components/leave'
import { Loading } from '@/components/loading'

/** A tapped push message opens its page in the window that is already there. A form with typed text asks first (FR-PWA-4). */
export function OpenFromPush() {
  const router = useRouter()
  const [opening, startOpening] = useTransition()
  useEffect(() => {
    const onMessage = ({ data }: MessageEvent) => {
      if (typeof data?.open !== 'string') return
      const { pathname, search } = new URL(data.open)
      const target = pathname + search
      const open = () => startOpening(() => (target === location.pathname + location.search ? router.refresh() : router.push(target)))
      if (somethingTyped()) askToLeave(open)
      else open()
    }
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage)
  }, [router])
  return opening && <Loading />
}
