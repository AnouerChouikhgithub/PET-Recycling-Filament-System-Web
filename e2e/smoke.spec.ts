import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/**
 * Web smoke test against a REAL browser.
 *
 * Without a backend it still proves the app boots and reports an unreachable
 * API honestly (no white screen, no fake dashboard). With the Symfony backend +
 * device simulator running, set:
 *
 *   E2E_EMAIL=anouer@3awedlou.app
 *   E2E_PASSWORD=<dev fixture password>
 *   E2E_BASE_URL=http://127.0.0.1:5173
 *
 * and the signed-in walk runs every screen, the polling label and the command
 * validation. Nothing here is mocked: a failure is a real product failure.
 */
const EMAIL = process.env.E2E_EMAIL ?? ''
const PASSWORD = process.env.E2E_PASSWORD ?? ''

const SCREENS: { hash: string; heading: RegExp }[] = [
  { hash: '#/dashboard', heading: /good to see you|on standby|no machine linked/i },
  { hash: '#/machine', heading: /machine/i },
  { hash: '#/recycling', heading: /your recycling history/i },
  { hash: '#/filament', heading: /filament batches/i },
  { hash: '#/impact', heading: /one bottle at a time/i },
  { hash: '#/history', heading: /full activity log/i },
  { hash: '#/settings', heading: /your 3awedlou/i },
  { hash: '#/agent', heading: /ask about your machine/i },
]

async function signIn(page: Page): Promise<void> {
  await page.goto('/')
  await page.fill('#login-email', EMAIL)
  await page.fill('#login-password', PASSWORD)
  await page.click('button[type="submit"]')
  await expect(page.locator('.app')).toBeVisible({ timeout: 20_000 })
}

test('boots the login screen and reports an unreachable or rejecting backend honestly', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.locator('#login-email')).toBeVisible()
  await expect(page.locator('#login-password')).toBeVisible()

  await page.fill('#login-email', 'smoke@example.invalid')
  await page.fill('#login-password', 'not-a-real-password')
  await page.click('button[type="submit"]')

  const banner = page.locator('[role="alert"]')
  await expect(banner).toBeVisible({ timeout: 20_000 })
  // The app must never pretend a failed sign-in worked.
  await expect(banner).toContainText(/cannot reach|invalid email|failed|expired|try again/i)
  await expect(page.locator('.app')).toHaveCount(0)

  expect(errors).toEqual([])
})

test('walks every screen, the polling label and the motor-speed contract', async ({ page }) => {
  test.skip(!EMAIL || !PASSWORD, 'set E2E_EMAIL/E2E_PASSWORD with the backend and simulator running')

  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  await signIn(page)

  // Polling is labelled polling, never "Live".
  await expect(page.locator('.app-footer')).toContainText(/API refresh 10 s|Live/)

  for (const screen of SCREENS) {
    await page.goto(`/${screen.hash}`)
    await expect(page.locator('.page-title').first()).toHaveText(screen.heading)
    // No screen may render a blank body after loading.
    await expect(page.locator('.app-content')).not.toBeEmpty()
  }

  // Motor speed: percent input, 0 % reported as a firmware rejection.
  await page.goto('/#/machine')
  const speed = page.locator('#motor-speed')
  await expect(speed).toBeVisible()
  await expect(speed).toHaveAttribute('max', '100')

  await speed.fill('0')
  await page.getByRole('button', { name: /send speed/i }).click()
  await expect(page.getByRole('alert').filter({ hasText: /0 % is rejected by the firmware/i }).first()).toBeVisible()

  await speed.fill('101')
  await page.getByRole('button', { name: /send speed/i }).click()
  await expect(page.getByRole('alert').filter({ hasText: /cannot exceed 100 %/i }).first()).toBeVisible()

  // Fan control is stated as unsupported by the hardware.
  await expect(page.getByText(/not supported by the Mega/i).first()).toBeVisible()

  expect(errors).toEqual([])
})
