import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** What a fake provider does with the next requests: answer this, never answer, or cut the connection. */
export type Reaction = { status: number; headers?: Record<string, string>; body?: string } | 'hang' | 'cut'
export type Received = { path: string; headers: http.IncomingHttpHeaders; body: Buffer }

/** Stands in for the push services and the SMS provider. Real HTTPS, with a certificate made on the spot. */
export async function fakeHttps() {
  const dir = mkdtempSync(join(tmpdir(), 'backline-cert-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', `${dir}/key`, '-out', `${dir}/cert`], { stdio: 'ignore' })
  const fake = {
    received: [] as Received[],
    react: (_request: Received): Reaction | Promise<Reaction> => ({ status: 201 }),
    port: 0,
    close: async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    },
  }
  const server = https.createServer({ key: readFileSync(`${dir}/key`), cert: readFileSync(`${dir}/cert`) }, (request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', async () => {
      const received = { path: request.url ?? '', headers: request.headers, body: Buffer.concat(chunks) }
      fake.received.push(received)
      const reaction = await fake.react(received)
      if (reaction === 'cut') request.socket.destroy()
      else if (reaction !== 'hang') response.writeHead(reaction.status, reaction.headers).end(reaction.body)
    })
  })
  rmSync(dir, { recursive: true })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  fake.port = (server.address() as AddressInfo).port
  return fake
}

/** Sends everything to the fake server instead of the real host. The rest of the sending code is the real one. */
export const toFake = (port: number): https.RequestOptions => ({ hostname: '127.0.0.1', port, rejectUnauthorized: false })

type SmtpStep = 'greeting' | 'AUTH' | 'MAIL' | 'RCPT' | 'message'

/** A small mail server. `react` gives the reply to a step; empty means "accepted". */
export async function fakeSmtp() {
  const sockets = new Set<net.Socket>()
  const fake = {
    received: [] as string[],
    react: (_step: SmtpStep, _text: string): string | 'hang' | 'cut' | undefined | Promise<string | undefined> => undefined,
    port: 0,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise((done) => server.close(done))
    },
  }
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket)).on('error', () => {})
    const reply = async (step: SmtpStep, accepted: string, text = '') => {
      const reaction = (await fake.react(step, text)) ?? accepted
      if (reaction === 'cut') socket.destroy()
      else if (reaction !== 'hang') socket.write(`${reaction}\r\n`)
      return reaction === accepted
    }
    let buffer = ''
    let inMessage = false
    socket.setEncoding('utf8').on('data', async (chunk: string) => {
      buffer += chunk
      for (;;) {
        const end = inMessage ? '\r\n.\r\n' : '\r\n'
        const at = buffer.indexOf(end)
        if (at < 0) return
        const text = buffer.slice(0, at)
        buffer = buffer.slice(at + end.length)
        if (inMessage) {
          inMessage = false
          fake.received.push(text)
          await reply('message', '250 accepted', text)
        } else if (/^EHLO/i.test(text)) socket.write('250-fake\r\n250 AUTH PLAIN\r\n')
        else if (/^AUTH/i.test(text)) await reply('AUTH', '235 ok')
        else if (/^MAIL/i.test(text)) await reply('MAIL', '250 ok')
        else if (/^RCPT/i.test(text)) await reply('RCPT', '250 ok')
        else if (/^DATA/i.test(text)) {
          inMessage = true
          socket.write('354 go ahead\r\n')
        } else socket.write('250 ok\r\n')
      }
    })
    void reply('greeting', '220 fake')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  fake.port = (server.address() as AddressInfo).port
  return fake
}
