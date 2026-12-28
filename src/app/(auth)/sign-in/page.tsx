import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { isManager } from '@/lib/permissions'
import { currentMember } from '@/lib/session'
import { SignInForm } from './sign-in-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('common'))('signIn.title') }
}

export default async function SignInPage() {
  const member = await currentMember()
  if (member) redirect(isManager(member) ? '/' : '/me')
  const t = await getTranslations('common')
  return (
    <>
      <h1 className="mb-6">{t('signIn.title')}</h1>
      <SignInForm />
    </>
  )
}
