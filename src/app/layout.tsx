import '@fontsource-variable/sofia-sans/wght.css'
import '@fontsource-variable/sofia-sans-condensed/wght.css'
import './fonts/macedonian.css'
import './globals.css'
import { SerwistProvider } from '@serwist/turbopack/react'
import type { Metadata, Viewport } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { getTranslations } from 'next-intl/server'
import { Toaster } from 'sonner'
import { OpenFromPush } from '@/features/me/open-from-push'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('common')
  return {
    title: { default: t('app'), template: `%s | ${t('app')}` },
    description: t('appDescription'),
    robots: { index: false },
    icons: { icon: '/icons/favicon-48.png', apple: '/icons/apple-touch-icon.png' },
    appleWebApp: { capable: true, title: t('app'), statusBarStyle: 'default' },
    formatDetection: { telephone: false },
  }
}
export const viewport: Viewport = { themeColor: '#1f1168', viewportFit: 'cover' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <NextIntlClientProvider>
          {/* cacheOnNavigation would store pages with company data on the phone; reloadOnOnline would lose a half-filled form. */}
          <SerwistProvider swUrl="/serwist/sw.js" cacheOnNavigation={false} reloadOnOnline={false} disable={process.env.NODE_ENV === 'development'}>
            {children}
          </SerwistProvider>
          <OpenFromPush />
          <Toaster position="top-center" toastOptions={{ className: 'font-sans! text-base!' }} />
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
