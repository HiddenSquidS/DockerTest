'use client'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { OverlapList } from './overlap-list'
import type { Overlap } from './overlaps'

/** Second step of a save that would put someone on two shifts at once: which ones, and whether that is fine. */
export function OverlapConfirm({ overlaps, busy, onAllow, onBack }: { overlaps: Overlap[]; busy: boolean; onAllow: () => void; onBack: () => void }) {
  const t = useTranslations('crew.overlap')
  const common = useTranslations('common')
  return (
    <>
      <Notice tone="warn" title={t('title')}>{t('text')}</Notice>
      <OverlapList overlaps={overlaps} className="mt-4 border-y border-line" />
      <Actions>
        <Button busy={busy} onClick={onAllow}>{t('allow')}</Button>
        <Button variant="quiet" onClick={onBack}>{common('keep')}</Button>
      </Actions>
    </>
  )
}
