import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.E2E_PORT ?? 3100)

/** Runs against the production build (`npm run build` first), with a fresh database and the demo data. */
export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  // Long, because a slow machine is no fault. Tests wait for what they expect and end as soon as it is there.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  // The whole Chromium: the smaller one that Playwright takes otherwise knows no notifications.
  // LANGUAGE: whether a date field begins with the day follows the language of the browser, not `locale`.
  // CHROMIUM_PATH: use a browser that is already installed instead of Playwright's own
  use: { channel: process.env.CHROMIUM_PATH ? undefined : 'chromium', launchOptions: { executablePath: process.env.CHROMIUM_PATH, env: { ...process.env, LANGUAGE: 'en_GB' } }, baseURL: `http://localhost:${port}`, trace: 'off', locale: 'en-GB', timezoneId: 'Europe/Skopje' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testMatch: /.*\.desktop\.ts/ },
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } }, testMatch: /.*\.phone\.ts/ },
  ],
})
