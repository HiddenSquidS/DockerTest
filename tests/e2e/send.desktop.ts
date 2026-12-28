import { expect, test } from '@playwright/test'

test('the health addresses answer without signing in and show no data', async ({ request }) => {
  const app = await request.get('/health')
  expect([app.status(), await app.text()]).toEqual([200, 'ok'])
  // No worker runs beside these tests, so either answer can be right
  const messages = await request.get('/health/messages')
  expect(['200 ok', '503 messages are waiting']).toContain(`${messages.status()} ${await messages.text()}`)
})

test('without a live SMS provider there is no address for its reports', async ({ request }) => {
  const response = await request.post('/api/sms/report', { data: { results: [] } })
  expect(response.status()).toBe(404)
})
