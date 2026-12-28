import { getTranslations } from 'next-intl/server'
import { Mark } from '@/components/logo'
import { ForgetDevice } from '@/features/me/forget-device'

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations('common')
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[2fr_3fr] lg:grid-rows-1">
      <ForgetDevice />
      <header className="flex items-center gap-3 bg-congo-deep px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-5 text-white lg:items-end lg:p-10">
        <Mark className="size-9 lg:size-16" />
        <p className="font-condensed text-3xl leading-none font-bold lg:text-6xl">{t('app')}</p>
      </header>
      <main className="w-full max-w-md px-6 py-8 lg:self-center lg:px-16 lg:py-10 lg:box-content">{children}</main>
    </div>
  )
}
