'use client'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { formatRange } from '@/lib/time'
import type { Overlap } from './overlaps'
import { overlapText } from './overlap-text'

/** Second step of a save that would put someone on two shifts at once: which ones, and whether that is fine. */
export function OverlapConfirm({ overlaps, busy, onAllow, onBack }: { overlaps: Overlap[]; busy: boolean; onAllow: () => void; onBack: () => void }) {
  const t = useTranslations('crew.overlap')
  const crew = useTranslations('crew')
  const common = useTranslations('common')
  return (
    <>
      <Notice tone="warn" title={t('title')}>{t('text')}</Notice>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {overlaps.map((o) => (
          <li key={o.key} className="py-3">
            <p className="font-semibold">{t('both', { name: o.employeeName })}</p>
            <ul className="mt-1 list-disc pl-5">
              <li>{t('shift', { shift: o.shift.name, range: formatRange(o.shift.startsAt, o.shift.endsAt, o.shift.timeZone) })}</li>
              <li>{overlapText(crew, o)}</li>
            </ul>
          </li>
        ))}
      </ul>
      <Actions>
        <Button busy={busy} onClick={onAllow}>{t('allow')}</Button>
        <Button variant="quiet" onClick={onBack}>{common('keep')}</Button>
      </Actions>
    </>
  )
}
