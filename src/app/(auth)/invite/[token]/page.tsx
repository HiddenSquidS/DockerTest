import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { ButtonLink } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { findInvitation } from '@/features/people/invitations'
import { currentMember } from '@/lib/session'
import { AcceptForm } from './accept-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('people.invite'))('title') }
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const t = await getTranslations('people.auth')
  const invitation = await findInvitation(token)
  if (!invitation)
    return (
      <>
        <h1>{t('inviteInvalidTitle')}</h1>
        <p className="mt-3 mb-6">{t('inviteInvalidText')}</p>
        <ButtonLink href="/sign-in">{t('toSignIn')}</ButtonLink>
      </>
    )
  const { full_name: name, company_name: company, email } = invitation
  if (invitation.login_is_linked)
    return (
      <>
        <h1>{t('inviteInUseTitle')}</h1>
        <p className="mt-3 mb-6 wrap-anywhere">{t('inviteInUseText', { email, company })}</p>
        <ButtonLink href="/sign-in">{t('toSignIn')}</ButtonLink>
      </>
    )
  return (
    <>
      <h1 className="wrap-anywhere">{t('inviteTitle', { name })}</h1>
      <p className="mt-2 mb-6 text-soft">{t('inviteText', { company })}</p>
      {(await currentMember()) && <Notice tone="warn" className="mb-5">{t('inviteSignedIn', { name })}</Notice>}
      <AcceptForm token={token} email={email} />
    </>
  )
}
