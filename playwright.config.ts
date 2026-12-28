import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.E2E_PORT ?? 3100)

/** Runs against the production build (`npm run build` first), with a fresh database and the demo data. */
export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  reporter: [['list']],
  // CHROMIUM_PATH: use a browser that is already installed instead of Playwright's own
  use: { launchOptions: { executablePath: process.env.CHROMIUM_PATH }, baseURL: `http://localhost:${port}`, trace: 'off', locale: 'en-GB', timezoneId: 'Europe/Skopje' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testMatch: /.*\.desktop\.ts/ },
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } }, testMatch: /.*\.phone\.ts/ },
  ],
})
