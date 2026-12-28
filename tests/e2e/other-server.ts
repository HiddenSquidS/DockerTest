import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { serverEnv } from './global-setup'

/** A second copy of the built app that cannot reach its database */
export async function serverWithoutDatabase(env: Record<string, string> = {}) {
  const probe = createServer().listen(0)
  await new Promise((done) => probe.once('listening', done))
  const { port } = probe.address() as AddressInfo
  await new Promise((done) => probe.close(done))
  const server = spawn('node', ['.next/standalone/server.js'], { env: { ...serverEnv(String(port)), NODE_ENV: 'production', DATABASE_URL: 'postgres://app:x@127.0.0.1:1/away', ...env } })
  let output = ''
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => (output += chunk))
  for (let i = 0; (await fetch(`http://localhost:${port}/health`).then((r) => r.status, () => 0)) !== 503; i++) {
    if (i > 100) throw new Error('The server without a database did not start')
    await new Promise((r) => setTimeout(r, 200))
  }
  return { port, output: () => output, stop: () => void server.kill() }
}
