import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { nextPath } from '@/lib/next-path'
import { currentMember } from '@/lib/session'
import { SignInForm } from './sign-in-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('common'))('signIn.title') }
}

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: unknown }> }) {
  const next = nextPath((await searchParams).next)
  if (await currentMember()) redirect(next)
  const t = await getTranslations('common')
  return (
    <>
      <h1 className="mb-6">{t('signIn.title')}</h1>
      <SignInForm next={next} />
    </>
  )
}
