import { getTranslations } from 'next-intl/server'
import { Mark } from '@/components/logo'
import { ForgetDevice } from '@/features/me/forget-device'

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations('common')
  return (
    <div className="dotted grid min-h-dvh grid-rows-[auto_1fr] justify-items-center px-4">
      <ForgetDevice />
      <header className="flex items-center gap-2.5 pt-[max(2rem,env(safe-area-inset-top))] pb-6 sm:pt-20">
        <Mark className="size-8" />
        <p className="text-2xl font-medium tracking-tight">{t('app')}</p>
      </header>
      <main className="mb-8 w-full max-w-md self-start rounded-sheet border border-line bg-paper p-5 sm:p-8">{children}</main>
    </div>
  )
}
