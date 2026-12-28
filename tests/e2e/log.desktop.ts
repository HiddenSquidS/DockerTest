import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { serverEnv } from './global-setup'
import { signInAs } from './sign-in'

test('while the database is away, every failure is in the error log, without an address or token', async ({ page, request }) => {
  await signInAs(page, 'ana')
  const session = (await page.context().cookies()).find((c) => c.name === 'backline.session_token')!.value

  const probe = createServer().listen(0)
  await new Promise((done) => probe.once('listening', done))
  const { port } = probe.address() as AddressInfo
  await new Promise((done) => probe.close(done))
  const server = spawn('node', ['.next/standalone/server.js'], { env: { ...serverEnv(String(port)), NODE_ENV: 'production', DATABASE_URL: 'postgres://app:x@127.0.0.1:1/away' } })
  let output = ''
  for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => (output += chunk))
  try {
    const at = `http://localhost:${port}`
    await expect.poll(() => fetch(`${at}/health`).then((r) => r.status, () => 0), { timeout: 20_000 }).toBe(503)
    const headers = { origin: at, cookie: `backline.session_token=${session}` }
    const statuses = [
      await request.post(`${at}/api/auth/request-password-reset`, { headers, data: { email: 'ana@demo.example' } }),
      await request.post(`${at}/api/auth/reset-password`, { headers, data: { token: 'secretresettoken', newPassword: 'a long new password' } }),
      await request.post(`${at}/api/auth/sign-in/email`, { headers, data: { email: 'ana@demo.example', password: 'demo-password-1' } }),
      await request.get(`${at}/api/me/events`, { headers }),
      await request.get(`${at}/me`, { headers }),
      await request.get(`${at}/invite/secretinvitation`, { headers }),
    ].map((r) => r.status())
    expect(statuses).toEqual([500, 500, 500, 500, 500, 500])
    const logged = () => Array.from(output.matchAll(/"level":50.*"route":"([^"]+)","error":"db ECONNREFUSED"/g), (m) => m[1])
    await expect.poll(logged).toEqual([...Array(3).fill('/api/auth/[...all]'), '/api/me/events', '/me', '/me', '/invite/[token]']) // on /me the layout and the page fail
    expect(output).not.toMatch(new RegExp(`ana@|secretresettoken|secretinvitation|demo-password|${session.slice(0, 12)}`))
  } finally {
    server.kill()
  }
})
