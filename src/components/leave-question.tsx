'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useState, useTransition } from 'react'
import { watchLeaving } from './leave'
import { Loading } from './loading'
import { ConfirmDialog } from './ui/dialog'

/** Asks before a page is left on which something was typed and not saved. Once in the app; leave.ts says when. */
export function LeaveQuestion() {
  const t = useTranslations('common.leave')
  const [leave, setLeave] = useState<(() => void) | null>(null)
  const [leaving, start] = useTransition()
  useEffect(() => watchLeaving((next) => setLeave(() => next)), [])
  return (
    <>
      {leaving && <Loading />}
      <ConfirmDialog
        open={leave !== null}
        onOpenChange={() => setLeave(null)}
        title={t('title')}
        confirm={t('confirm')}
        onConfirm={() => {
          if (leave) start(leave)
          setLeave(null)
        }}
      >
        <p>{t('text')}</p>
      </ConfirmDialog>
    </>
  )
}
