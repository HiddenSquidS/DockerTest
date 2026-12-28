import { Check } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { ButtonLink } from '@/components/ui/button'
import { Panel } from '@/components/ui/page'

/** What a new company does first. Shown until the first event is planned. */
export async function FirstSteps({ items, people }: { items: number; people: number }) {
  const t = await getTranslations('crew.home.start')
  const home = await getTranslations('crew.home')
  const steps = [
    { title: t('gear'), action: t('gearAction'), text: t('gearText'), href: '/inventory/new', done: items > 0 && t('gearDone', { count: items }) },
    { title: t('people'), action: t('peopleAction'), text: t('peopleText'), href: '/people/new', done: people > 0 && t('peopleDone', { count: people }) },
    { title: t('event'), action: home('plan'), text: t('eventText'), href: '/events/new', done: false },
  ]
  const current = steps.find((s) => !s.done)
  return (
    <Panel>
      <h2>{t('title')}</h2>
      <p className="mt-1 text-soft">{t('text')}</p>
      <ol className="mt-5">
        {steps.map((step, i) => (
          <li key={step.href} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 border-t border-line py-4 last:pb-0 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto]">
            <span className={`num grid size-7 place-items-center rounded-full border text-sm font-medium ${step.done ? 'border-transparent bg-go-pale text-go-ink' : 'border-line bg-paper'}`}>
              {step.done ? <Check role="img" aria-label={t('done')} className="size-5" /> : i + 1}
            </span>
            <div>
              <h3>{step.title}</h3>
              <p className="text-soft">{step.done || step.text}</p>
            </div>
            <ButtonLink href={step.href} variant={step === current ? 'primary' : 'secondary'} className="max-sm:col-start-2 max-sm:justify-self-start">{step.action}</ButtonLink>
          </li>
        ))}
      </ol>
    </Panel>
  )
}
