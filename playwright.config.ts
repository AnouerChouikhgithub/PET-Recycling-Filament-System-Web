import { defineConfig, devices } from '@playwright/test'

/**
 * Browser smoke test — runs against a Vite dev server (start it first) or a
 * deployed URL:
 *
 *   npm run dev            # terminal 1
 *   npm run test:e2e       # terminal 2
 *
 * `channel: 'chrome'` uses the Chrome installed on this machine, so no extra
 * browser download is required locally. Set E2E_CHANNEL=chromium when the
 * Playwright browsers are installed (CI).
 */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5173'

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: BASE_URL,
    channel: process.env.E2E_CHANNEL ?? 'chrome',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
})
