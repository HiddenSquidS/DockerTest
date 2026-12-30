import '@fontsource-variable/inter/wght.css'
import './globals.css'
import { SerwistProvider } from '@serwist/turbopack/react'
import type { Metadata, Viewport } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { getTranslations } from 'next-intl/server'
import { Toaster } from 'sonner'
import { LeaveQuestion } from '@/components/leave-question'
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
// resizes-content: Android's keyboard makes the page lower instead of covering the lower half of a dialog.
export const viewport: Viewport = { themeColor: '#ffffff', viewportFit: 'cover', interactiveWidget: 'resizes-content' }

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
          <LeaveQuestion />
          <Toaster position="bottom-right" offset={{ bottom: 'var(--toast-bottom)' }} mobileOffset={{ bottom: 'var(--toast-bottom)' }} toastOptions={{ className: 'font-sans! text-sm! text-ink! border-line! rounded-panel! shadow-float! pointer-events-auto' }} />
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
