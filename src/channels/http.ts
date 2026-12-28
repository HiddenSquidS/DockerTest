import https from 'node:https'

export type Answer = { status: number; retryAfter?: number; body: string }

/** No answer came. `reached`: the provider was connected, so it may have accepted the message. */
export class SendError extends Error {
  constructor(
    readonly code: string,
    readonly reached: boolean,
  ) {
    super(code)
    this.name = 'SendError'
  }
}

export type Post = (url: string, headers: Record<string, string>, body: string | Buffer) => Promise<Answer>

const MAX_ANSWER = 64 * 1024

/** POST over HTTPS with a total time limit. `options` are for tests, which send everything to a local server. */
export function poster(options: https.RequestOptions = {}, timeoutMs = 10_000): Post {
  return (url, headers, body) =>
    new Promise((resolve, reject) => {
      let reached = false
      const signal = AbortSignal.timeout(timeoutMs)
      // A new connection each time: a kept one can break in a way that looks like "maybe sent"
      const request = https.request(url, { method: 'POST', headers, agent: false, signal, ...options })
      request.on('socket', (socket) => socket.once('secureConnect', () => (reached = true)))
      request.on('error', (error: NodeJS.ErrnoException) => reject(new SendError(signal.aborted ? 'timeout' : safeCode(error), reached)))
      request.on('response', (response) => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => {
          if (text.length < MAX_ANSWER) text += chunk
        })
        response.on('error', () => {}) // cut off halfway: the status is what counts
        response.on('close', () => resolve({ status: response.statusCode ?? 0, retryAfter: seconds(response.headers['retry-after']), body: text }))
      })
      request.end(body)
    })
}

/** The system's own error code in small letters. Never the message, which can hold an address. */
export const safeCode = (error: { code?: string }) => (/^\w{1,40}$/.test(error.code ?? '') ? error.code!.toLowerCase() : 'error')

/** Retry-After is a number of seconds or a date. */
function seconds(header: string | undefined): number | undefined {
  if (!header) return undefined
  const value = /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000
  return value > 0 ? Math.ceil(value) : undefined
}
