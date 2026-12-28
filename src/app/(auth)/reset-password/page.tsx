import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { ResetForm } from './reset-form'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('people.auth'))('resetTitle') }
}

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams
  return <ResetForm token={typeof token === 'string' ? token : null} />
}
