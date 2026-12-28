'use client'
import { usePathname, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState, useTransition } from 'react'
import { Loading } from '@/components/loading'
import { ConfirmDialog } from '@/components/ui/dialog'

/** A tapped push message opens its page in the window that is already there. A form with typed text asks first (FR-PWA-4). */
export function OpenFromPush() {
  const t = useTranslations('me')
  const router = useRouter()
  const path = usePathname()
  const typed = useRef(false)
  const [asking, setAsking] = useState<string | null>(null)
  const [opening, startOpening] = useTransition()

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
      else startOpening(() => router.push(pathname + search))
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
    <>
      {opening && <Loading />}
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={() => setAsking(null)}
        title={t('leaveForm.title')}
        confirm={t('leaveForm.leave')}
        onConfirm={() => {
          if (asking) startOpening(() => router.push(asking))
          setAsking(null)
        }}
      >
        <p>{t('leaveForm.text')}</p>
      </ConfirmDialog>
    </>
  )
}
