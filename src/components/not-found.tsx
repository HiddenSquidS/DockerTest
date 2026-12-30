import { getTranslations } from 'next-intl/server'
import { ButtonLink } from './ui/button'

/** Content of the page "Page not found", with the menu around it or without. */
export async function NotFound() {
  const t = await getTranslations('common.notFound')
  return (
    <>
      <h1>{t('title')}</h1>
      <p className="mt-2 mb-6 text-soft">{t('text')}</p>
      <ButtonLink href="/">{t('home')}</ButtonLink>
    </>
  )
}
