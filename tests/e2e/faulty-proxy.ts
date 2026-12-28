import { createServer, request as ask, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const app = { host: '127.0.0.1', port: Number(process.env.E2E_PORT ?? 3100) }

/** 502: the app behind it is down. silent: no answer at all. foreign: a hotel network's own page for everything. */
export type Fault = '502' | 'silent' | 'foreign'

/** Stands between the browser and the app, for what `setOffline` cannot show. `fail` says what happens to which requests. */
export async function faultyProxy() {
  let fault: { kind: Fault; path: RegExp } | null = null
  const silent: ServerResponse[] = []
  const server = createServer((req, res) => {
    if (!fault?.path.test(req.url!)) return pass(req, res)
    if (fault.kind === 'silent') return void silent.push(res)
    res.writeHead(fault.kind === '502' ? 502 : 200, { 'content-type': 'text/html' }).end(fault.kind === '502' ? '<h1>502 Bad Gateway</h1>' : '<h1>Hotel guest login</h1>')
  })
  await new Promise<void>((ready) => server.listen(0, ready))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    fail: (kind: Fault, path = /./) => void (fault = { kind, path }),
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

const own = `http://localhost:${app.port}`

function pass(req: IncomingMessage, res: ServerResponse) {
  const headers = { ...req.headers, host: `localhost:${app.port}`, ...(req.headers.origin && { origin: own }), ...(req.headers.referer && { referer: own }) }
  const onward = ask({ ...app, method: req.method, path: req.url, headers }, (answer) => {
    res.writeHead(answer.statusCode!, answer.headers)
    answer.pipe(res)
  })
  onward.on('error', () => res.destroy())
  req.pipe(onward)
}
