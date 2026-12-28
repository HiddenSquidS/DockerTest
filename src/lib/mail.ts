import nodemailer, { type Transporter } from 'nodemailer'
import { safeCode } from '@/channels/http'
import { env } from './env'

let transport: Transporter | undefined

export function mailTransport(): Transporter {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT ?? 587)
    const local = ['localhost', '127.0.0.1', 'mailpit'].includes(env('SMTP_HOST'))
    transport = nodemailer.createTransport({
      host: env('SMTP_HOST'),
      port,
      secure: port === 465,
      requireTLS: port !== 465 && !local, // never send a password or a reset link in the clear
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: env('SMTP_PASSWORD') } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    })
    transport.use('stream', (mail, done) => {
      const { onHandedOver } = mail.data as Mail
      if (onHandedOver) {
        const create = mail.message.createReadStream.bind(mail.message)
        mail.message.createReadStream = (options) => create(options).once('end', onHandedOver)
      }
      done()
    })
  }
  return transport
}

export type Mail = {
  to: string
  subject: string
  text: string
  html?: string
  replyTo?: string
  messageId?: string
  /** Gives up when this ends */
  signal?: AbortSignal
  /** Called once the server has the whole message. An error after that does not mean that it was not sent. */
  onHandedOver?: () => void
}

/** Sends now. Used directly for invitations and resets, and by the worker for everything else. */
export const sendMail = (mail: Mail) =>
  mailTransport().sendMail({ from: env('MAIL_FROM'), headers: { 'Auto-Submitted': 'auto-generated' }, ...mail }) // asks holiday replies to stay quiet

export type SmtpError = { code?: string; originalCode?: string; command?: string; responseCode?: number }

/** What went wrong in one word: `email_535`, `email_econnrefused`, `email_timeout`. Never the server's own text, which can hold the address. */
export function mailErrorCode(error: unknown): string {
  const { responseCode, code, originalCode } = error as SmtpError
  return `email_${responseCode ?? (code === 'EABORT' ? 'timeout' : safeCode({ code: originalCode ?? code }))}`
}
