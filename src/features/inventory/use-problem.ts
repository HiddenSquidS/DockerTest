import { useTranslations } from 'next-intl'
import type { FieldError } from 'react-hook-form'

type Problem = Parameters<ReturnType<typeof useTranslations<'inventory.problems'>>>[0]

/** The text for a mistake in a field. The schemas give a key of inventory.problems. */
export function useProblem() {
  const t = useTranslations('inventory.problems')
  return (error: FieldError | undefined) => error && t(error.message as Problem)
}
