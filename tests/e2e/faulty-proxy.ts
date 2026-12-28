import { createServer, request as ask, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test as base } from '@playwright/test'

const app = { host: '127.0.0.1', port: Number(process.env.E2E_PORT ?? 3100) }

/**
 * 502: the app behind it is down. silent: the request gets nowhere and no answer comes. lost: the app gets the request,
 * but its answer never arrives. dropped: the same, and the connection breaks. foreign: a hotel network's own page for everything.
 * half: the answer stops in the middle. cut: there the connection ends as well. drip: a few bytes every second.
 * A number: another server answers, at this port.
 */
export type Fault = '502' | 'silent' | 'lost' | 'dropped' | 'foreign' | 'half' | 'cut' | 'drip' | number

/** Stands between the browser and the app, for what `setOffline` cannot show. `fail` says what happens to which requests, and to how many. */
export async function faultyProxy() {
  let fault: { kind: Fault; path: RegExp; times: number; status: number } | null = null
  let failed = 0
  const silent: ServerResponse[] = []
  const server = createServer((req, res) => {
    if (!fault?.path.test(req.url!) || failed >= fault.times) return pass(req, res)
    failed++
    const { kind, status } = fault
    if (typeof kind === 'number') return pass(req, res, { port: kind })
    if (kind === 'half' || kind === 'cut' || kind === 'drip') return passPart(req, res, kind)
    if (kind === 'silent') return void silent.push(res)
    if (kind === 'lost') return pass(req, res, { instead: () => silent.push(res) })
    if (kind === 'dropped') return pass(req, res, { instead: () => req.socket.destroy() })
    res.writeHead(kind === '502' ? 502 : status, { 'content-type': 'text/html' }).end(kind === '502' ? '<h1>502 Bad Gateway</h1>' : '<h1>Hotel guest login</h1>')
  })
  await new Promise<void>((ready) => server.listen(0, ready))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    /** `status` is that of the hotel's page. */
    fail: (kind: Fault, path = /./, { times = Infinity, status = 200 } = {}) => {
      fault = { kind, path, times, status }
      failed = 0
    },
    failed: () => failed,
    repair: () => {
      fault = null
      for (const res of silent.splice(0)) res.destroy()
    },
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}

/** Every page of these tests goes through `line`. */
export const test = base.extend<{ line: Awaited<ReturnType<typeof faultyProxy>> }>({
  line: async ({}, run) => {
    const line = await faultyProxy()
    await run(line)
    line.close()
  },
  baseURL: async ({ line }, run) => run(line.url),
})

const own = `http://localhost:${app.port}`

/** `instead`: what to do when the app has answered, in place of handing that on */
function pass(req: IncomingMessage, res: ServerResponse, { port = app.port, instead }: { port?: number; instead?: () => void } = {}) {
  const onward = askApp(req, port, (answer) => {
    if (instead) return void answer.resume().on('end', instead)
    res.writeHead(answer.statusCode!, answer.headers)
    answer.pipe(res)
  })
  onward.on('error', () => res.destroy())
}

function passPart(req: IncomingMessage, res: ServerResponse, kind: 'half' | 'cut' | 'drip') {
  askApp(req, app.port, (answer) => {
    const { 'content-length': _, ...headers } = answer.headers
    res.writeHead(answer.statusCode!, headers)
    let body = Buffer.alloc(0)
    answer.on('data', (part) => (body = Buffer.concat([body, part])))
    answer.on('end', () => {
      if (!body.length) return res.end()
      res.write(body.subarray(0, 300))
      if (kind === 'cut') setTimeout(() => res.destroy(), 100)
      if (kind !== 'drip') return
      let at = 300
      const timer = setInterval(() => res.write(body.subarray(at, (at += 10))), 1000)
      res.on('close', () => clearInterval(timer))
    })
  })
}

function askApp(req: IncomingMessage, port: number, onAnswer: (answer: IncomingMessage) => void) {
  const headers = { ...req.headers, host: `localhost:${app.port}`, ...(req.headers.origin && { origin: own }), ...(req.headers.referer && { referer: own }) }
  const onward = ask({ ...app, port, method: req.method, path: req.url, headers }, onAnswer)
  req.pipe(onward)
  return onward
}
