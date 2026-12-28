import { expect, test } from '@playwright/test'
import { serverWithoutDatabase } from './other-server'
import { signInAs } from './sign-in'

test('while the database is away, every failure is in the error log, without an address or token', async ({ page, request }) => {
  await signInAs(page, 'ana')
  const session = (await page.context().cookies()).find((c) => c.name === 'backline.session_token')!.value

  const server = await serverWithoutDatabase()
  try {
    const at = `http://localhost:${server.port}`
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
    const logged = () => Array.from(server.output().matchAll(/"level":50.*"route":"([^"]+)","error":"db ECONNREFUSED"/g), (m) => m[1])
    await expect.poll(logged).toEqual([...Array(3).fill('/api/auth/[...all]'), '/api/me/events', '/me', '/me', '/invite/[token]']) // on /me the layout and the page fail
    expect(server.output()).not.toMatch(new RegExp(`ana@|secretresettoken|secretinvitation|demo-password|${session.slice(0, 12)}`))
  } finally {
    server.stop()
  }
})
