'use client'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { useAction } from '@/components/use-action'
import { markTold } from './actions'

export function ToldButton({ notificationIds, name }: { notificationIds: string[]; name: string }) {
  const t = useTranslations('crew.attention')
  const { submit, busy } = useAction(markTold, { done: t('toldDone'), toastErrors: true })
  return <Button size="small" variant="secondary" busy={busy} aria-label={t('toldNamed', { name })} onClick={() => submit({ notificationIds })}>{t('told')}</Button>
}
