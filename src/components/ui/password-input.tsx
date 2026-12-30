'use client'
import { useTranslations } from 'next-intl'
import { useState, type ComponentProps } from 'react'
import { cn } from '@/lib/cn'
import { Input } from './form'

/** A password with a button to see what was typed. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const t = useTranslations('people.auth')
  const [visible, setVisible] = useState(false)
  return (
    <div className="relative">
      <Input {...props} type={visible ? 'text' : 'password'} className={cn('pr-20', className)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" onClick={() => setVisible(!visible)} className="absolute inset-y-0 right-0 min-w-16 rounded-input px-3 text-sm font-medium text-soft hover:text-ink">
        {visible ? t('hide') : t('show')}
      </button>
    </div>
  )
}
