'use client'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import type { ErrorCode } from '@/lib/errors'

/** Why a dialog has nothing to show. After an update of the app only reloading the page helps. */
export function LoadError({ error, retry, className }: { error: ErrorCode; retry?: () => void; className?: string }) {
  const t = useTranslations('gear.picker')
  const common = useTranslations('common')
  const errors = useTranslations('errors')
  const [text, onClick] = error === 'app_updated' ? [common('reload'), () => location.reload()] : [t('retry'), retry]
  return <Notice tone="error" className={className} action={onClick && <Button size="small" variant="secondary" onClick={onClick}>{text}</Button>}>{errors(error)}</Notice>
}
