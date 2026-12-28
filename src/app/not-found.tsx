import { getTranslations } from 'next-intl/server'
import { ButtonLink } from '@/components/ui/button'

export default async function NotFound() {
  const t = await getTranslations('common.notFound')
  return (
    <div className="mx-auto max-w-lg p-6 pt-16">
      <h1>{t('title')}</h1>
      <p className="mt-2 mb-6 text-soft">{t('text')}</p>
      <ButtonLink href="/">{t('home')}</ButtonLink>
    </div>
  )
}
