import '@fontsource-variable/sofia-sans/wght.css'
import '@fontsource-variable/sofia-sans-condensed/wght.css'
import './globals.css'
import type { Metadata, Viewport } from 'next'
import { NextIntlClientProvider } from 'next-intl'
import { getTranslations } from 'next-intl/server'
import { Toaster } from 'sonner'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('common')
  return { title: { default: t('app'), template: `%s | ${t('app')}` }, description: t('appDescription'), robots: { index: false } }
}
export const viewport: Viewport = { themeColor: '#1f1168', viewportFit: 'cover' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <NextIntlClientProvider>
          {children}
          <Toaster position="top-center" toastOptions={{ className: 'font-sans! text-base!' }} />
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
