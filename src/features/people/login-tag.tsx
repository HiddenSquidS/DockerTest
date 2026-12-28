import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Tag } from '@/components/ui/feedback'
import type { LoginState } from './queries'

const looks = { none: 'plain', invited: 'wait', expired: 'stop' } as const

/** Signed up is the normal case and stays quiet; the others may need something from the manager. */
export function LoginTag({ login }: { login: LoginState }) {
  const t = useTranslations('people.login')
  return login === 'active' ? (
    <span className="inline-flex items-center gap-1 text-sm text-soft whitespace-nowrap"><Check aria-hidden className="size-4 text-go-ink" />{t('active')}</span>
  ) : (
    <Tag look={looks[login]}>{t(login)}</Tag>
  )
}
