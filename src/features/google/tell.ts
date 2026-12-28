import { appUrl } from '@/lib/env'
import { log } from '@/lib/log'
import { mailErrorCode, sendMail } from '@/lib/mail'
import { translator } from '@/messages/translator'

/** What was connected, and the page where it can be disconnected */
const pages = { googleConnected: '/profile', calendarConnected: '/profile', companyCalendarConnected: '/settings' } as const

/**
 * Tells the login's own address that a Google account was connected: it may have been someone else, on a phone left unlocked.
 * The way out that this names, a new password, signs out everywhere and disconnects a Google account to sign in with
 * (endGoogle in src/lib/auth.ts). Nobody waits for it, and it can fail: the account is connected by then.
 */
export async function tellConnected(email: string, what: keyof typeof pages): Promise<void> {
  const t = translator('send')
  try {
    await sendMail({ to: email, subject: t(`${what}.subject`), text: t(`${what}.text`, { link: `${appUrl()}/forgot-password`, page: appUrl() + pages[what] }) })
  } catch (error) {
    log.error({ code: mailErrorCode(error) }, 'email about a connected Google account not sent')
  }
}
