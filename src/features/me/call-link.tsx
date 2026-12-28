import { Phone } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { formatPhone } from '@/lib/phone'
import type { Company } from './types'

export function CallLink({ company }: { company: Company }) {
  const t = useTranslations('me')
  return (
    <a href={`tel:${company.phone}`} className="inline-flex min-h-11 items-center gap-2 font-semibold text-congo underline underline-offset-4">
      <Phone aria-hidden className="size-5 shrink-0" /> <span>{t('event.call', { company: company.name })} <span className="num font-normal whitespace-nowrap">{formatPhone(company.phone)}</span></span>
    </a>
  )
}
