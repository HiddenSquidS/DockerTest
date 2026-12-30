import { useTranslations } from 'next-intl'
import { readProblem } from '@/lib/text'

/** The text for a mistake in one field, from the schemas for people, settings and the own profile. */
export function useProblems() {
  const t = useTranslations('people.problems')
  const errors = useTranslations('errors')
  return (problem: string | undefined) => {
    if (!problem) return undefined
    if (problem === 'phone_invalid') return errors(problem)
    const { key, max } = readProblem(problem)
    return t(key as Parameters<typeof t>[0], { max })
  }
}
