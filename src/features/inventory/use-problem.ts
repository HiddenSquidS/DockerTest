import { useTranslations } from 'next-intl'
import type { FieldError } from 'react-hook-form'
import { readProblem } from '@/lib/text'

type Problem = Parameters<ReturnType<typeof useTranslations<'inventory.problems'>>>[0]

/** The text for a mistake in a field. The schemas give a key of inventory.problems. */
export function useProblem() {
  const t = useTranslations('inventory.problems')
  return (error: FieldError | undefined) => {
    if (!error) return undefined
    const { key, max } = readProblem(error.message ?? '')
    return t(key as Problem, { max })
  }
}
