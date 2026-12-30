import type { Messages } from './src/messages'

declare module 'next-intl' {
  interface AppConfig {
    Messages: Messages
    Locale: 'en'
  }
}

declare global {
  /** Not in TypeScript's own list yet, and not in Safari and Firefox: https://developer.mozilla.org/docs/Web/API/CloseWatcher */
  class CloseWatcher extends EventTarget {
    onclose: (() => void) | null
    close(): void
    destroy(): void
  }
  interface Window {
    CloseWatcher?: typeof CloseWatcher
  }
}
