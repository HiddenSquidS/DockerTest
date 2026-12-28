import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { GoogleButton, Or } from '@/features/google/google-button'
import { GoogleResult } from '@/features/google/google-result'
import { googleIsOn } from '@/google/client'
import { nextPath } from '@/lib/next-path'
import { currentMember } from '@/lib/session'
import { SignInForm } from './sign-in-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('common'))('signIn.title') }
}

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: unknown; google?: unknown }> }) {
  const query = await searchParams
  const next = nextPath(query.next)
  if (await currentMember()) redirect(next)
  const [t, tg] = [await getTranslations('common'), await getTranslations('google')]
  return (
    <>
      <h1 className="mb-6">{t('signIn.title')}</h1>
      <GoogleResult result={query.google} className="mb-5" />
      <SignInForm next={next} />
      {googleIsOn() && (
        <>
          <Or>{tg('or')}</Or>
          <GoogleButton purpose="signin" next={next} className="w-full">{tg('signIn')}</GoogleButton>
        </>
      )}
    </>
  )
}
