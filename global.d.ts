import type { Messages } from './src/messages'

declare module 'next-intl' {
  interface AppConfig {
    Messages: Messages
    Locale: 'en'
  }
}
