'use client'
import { Download } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { Panel } from '@/components/ui/page'
import { hasOffer, install, listenForOffer } from './install-offer'
import { deviceKind, isInstalled } from './push'

export function InstallSteps({ address }: { address: string }) {
  const t = useTranslations('me.install')
  const device = useSyncExternalStore(listenForOffer, () => (isInstalled() ? 'installed' : deviceKind()), () => null)
  const offered = useSyncExternalStore(listenForOffer, hasOffer, () => false)
  if (!device) return null
  if (device === 'installed') return <Panel><h2>{t('title')}</h2><p className="mt-1">{t('done')}</p></Panel>
  return (
    <Panel id="install" className="scroll-mt-4">
      <h2>{t('title')}</h2>
      <p className="mt-1 text-soft">{t('why')}</p>
      {device === 'android' && offered ? (
        <Button className="mt-4" onClick={install}><Download aria-hidden /> {t('button')}</Button>
      ) : (
        <ol className="mt-3 list-decimal space-y-2 pl-6 marker:font-condensed marker:font-bold">
          {device === 'computer'
            ? (['1', '2'] as const).map((n) => <li key={n} className="break-words">{t(`computer.${n}`, { address })}</li>)
            : (['1', '2', '3', '4'] as const).map((n) => <li key={n}>{t(`${device}.${n}`)}</li>)}
        </ol>
      )}
    </Panel>
  )
}
