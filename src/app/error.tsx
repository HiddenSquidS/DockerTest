'use client'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'

export default function ErrorPage({ reset }: { reset: () => void }) {
  const t = useTranslations('common.crash')
  return (
    <div className="mx-auto max-w-lg p-6 pt-16">
      <h1>{t('title')}</h1>
      <p className="mt-2 mb-6 text-soft">{t('text')}</p>
      <Button onClick={reset}>{t('retry')}</Button>
    </div>
  )
}
