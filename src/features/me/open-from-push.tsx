'use client'
import { usePathname, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ui/dialog'

/** A tapped push message opens its page in the window that is already there. A form with typed text asks first (FR-PWA-4). */
export function OpenFromPush() {
  const t = useTranslations('me.leaveForm')
  const router = useRouter()
  const path = usePathname()
  const typed = useRef(false)
  const [asking, setAsking] = useState<string | null>(null)

  useEffect(() => {
    typed.current = false
  }, [path])
  useEffect(() => {
    const onInput = (e: Event) => void (typed.current ||= e.target instanceof Element && e.target.closest('form') !== null)
    const onSubmit = () => void (typed.current = false)
    const onMessage = ({ data }: MessageEvent) => {
      if (typeof data?.open !== 'string') return
      const { pathname, search } = new URL(data.open)
      if (typed.current) setAsking(pathname + search)
      else router.push(pathname + search)
    }
    document.addEventListener('input', onInput)
    document.addEventListener('submit', onSubmit)
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => {
      document.removeEventListener('input', onInput)
      document.removeEventListener('submit', onSubmit)
      navigator.serviceWorker?.removeEventListener('message', onMessage)
    }
  }, [router])

  return (
    <ConfirmDialog
      open={asking !== null}
      onOpenChange={() => setAsking(null)}
      title={t('title')}
      confirm={t('leave')}
      onConfirm={() => {
        if (asking) router.push(asking)
        setAsking(null)
      }}
    >
      <p>{t('text')}</p>
    </ConfirmDialog>
  )
}
