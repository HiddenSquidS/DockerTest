import { createTranslator } from 'next-intl'
import { messages, type Messages } from './index'

/** Texts outside a page: emails, push, SMS, server commands. In pages use getTranslations() or useTranslations(). */
export const translator = <N extends keyof Messages>(namespace: N) => createTranslator({ locale: 'en', messages, namespace })
