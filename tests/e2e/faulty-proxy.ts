import { createServer, request as ask, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test as base } from '@playwright/test'

const app = { host: '127.0.0.1', port: Number(process.env.E2E_PORT ?? 3100) }

/**
 * 502: the app behind it is down. silent: the request gets nowhere and no answer comes. lost: the app gets the request,
 * but its answer never arrives. dropped: the same, and the connection breaks. foreign: a hotel network's own page for everything.
 */
export type Fault = '502' | 'silent' | 'lost' | 'dropped' | 'foreign'

/** Stands between the browser and the app, for what `setOffline` cannot show. `fail` says what happens to which requests, and to how many. */
async function faultyProxy() {
  let fault: { kind: Fault; path: RegExp; times: number } | null = null
  let failed = 0
  const silent: ServerResponse[] = []
  const server = createServer((req, res) => {
    if (!fault?.path.test(req.url!) || failed >= fault.times) return pass(req, res)
    failed++
    if (fault.kind === 'silent') return void silent.push(res)
    if (fault.kind === 'lost') return pass(req, res, () => silent.push(res))
    if (fault.kind === 'dropped') return pass(req, res, () => req.socket.destroy())
    res.writeHead(fault.kind === '502' ? 502 : 200, { 'content-type': 'text/html' }).end(fault.kind === '502' ? '<h1>502 Bad Gateway</h1>' : '<h1>Hotel guest login</h1>')
  })
  await new Promise<void>((ready) => server.listen(0, ready))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    fail: (kind: Fault, path = /./, times = Infinity) => {
      fault = { kind, path, times }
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
function pass(req: IncomingMessage, res: ServerResponse, instead?: () => void) {
  const headers = { ...req.headers, host: `localhost:${app.port}`, ...(req.headers.origin && { origin: own }), ...(req.headers.referer && { referer: own }) }
  const onward = ask({ ...app, method: req.method, path: req.url, headers }, (answer) => {
    if (instead) return void answer.resume().on('end', instead)
    res.writeHead(answer.statusCode!, answer.headers)
    answer.pipe(res)
  })
  onward.on('error', () => res.destroy())
  req.pipe(onward)
}
