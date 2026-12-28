'use client'
import { useLinkStatus } from 'next/link'
import { useTranslations } from 'next-intl'

/** Says at the top of the screen that a tapped page is on its way. Appears a moment late, so that nothing flashes on a good connection. */
export function Loading() {
  const t = useTranslations('common')
  return (
    <span role="status" className="appear-late pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto w-fit rounded-control bg-wait px-4 py-2 font-sans text-base font-semibold text-ink">
      {t('loading')}
    </span>
  )
}

/** Inside a link: shown from the tap until the page is there. */
export const LinkLoading = () => useLinkStatus().pending && <Loading />
