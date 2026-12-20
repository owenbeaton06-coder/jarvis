import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('Weather: several saved cities, the switcher and all of them on the COSMOS Earth', async () => {
  test.setTimeout(120_000)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  const app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'cosmos-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  let page: Page | undefined
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank')
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  const p = page!
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()))
  await p.setViewportSize({ width: 1500, height: 940 })
  await p.waitForSelector('text=J.A.R.V.I.S.')
  if (await p.getByText('System config').isVisible()) await p.keyboard.press('Escape')
  // Live Open-Meteo, as the app uses it. Places are saved through the real search box.
  const places = [['Toronto', 43.70011, -79.4163, 'America/Toronto'], ['New York', 40.71427, -74.00597, 'America/New_York'], ['Tokyo', 35.6895, 139.69171, 'Asia/Tokyo']].map(([name, latitude, longitude, timezone]) => ({ name, latitude, longitude, timezone }))
  await p.evaluate((l) => (window as any).jarvis.call('settings.update', { location: l[0], places: l }), places)
  await p.reload()
  await p.waitForSelector('text=J.A.R.V.I.S.')
  if (await p.getByText('System config').isVisible()) await p.keyboard.press('Escape')
  await p.getByTestId('system-toggle-science').click()
  await p.getByTestId('system-modules-science').getByRole('button', { name: /^COSMOS/ }).click()
  await expect(p.getByTestId('cosmos')).toBeVisible()
  await p.getByTestId('cosmos-nav-weather').click()
  const cities = p.getByTestId('cosmos-weather-city')
  await expect(cities).toHaveCount(3)
  for (const n of [0, 1, 2]) await expect(cities.nth(n)).toContainText('°', { timeout: 20000 })
  await p.waitForTimeout(2500)
  // Toronto faces us: its neighbour is labelled too, Tokyo is round the back.
  const pin = (name: string) => p.locator('.cosmos-pin', { hasText: name })
  await expect(pin('Toronto')).toBeVisible()
  await expect(pin('New York')).toBeVisible()
  await expect(pin('Tokyo')).toBeHidden()
  await p.screenshot({ path: 'test-results/weather-toronto.png' })
  await cities.nth(2).click()
  await p.waitForTimeout(2500)
  await expect(pin('Tokyo')).toBeVisible()
  await expect(pin('Toronto')).toBeHidden()
  await p.screenshot({ path: 'test-results/weather-tokyo.png' })
  await p.getByLabel('Add a city').fill('Paris')
  // The public search service can be slow or drop a request; ask again as a person would.
  await expect(async () => {
    await p.getByRole('button', { name: 'Search', exact: true }).click({ timeout: 16000 })
    await expect(p.getByTestId('place-results')).toBeVisible({ timeout: 16000 })
  }).toPass({ timeout: 50000 })
  await p.getByTestId('place-results').getByRole('button').first().click()
  await expect(cities).toHaveCount(4)
  await p.getByRole('button', { name: 'Remove New York' }).click()
  await expect(cities).toHaveCount(3)
  // Viewing another city leaves home (and so local time) alone.
  expect(await p.evaluate(() => (window as any).jarvis.call('settings.get').then((s: any) => s.location.name))).toBe('Toronto')
  await p.getByRole('button', { name: /^Home$/ }).first().click()
  await p.screenshot({ path: 'test-results/weather-home.png' })
  const sw = p.getByTestId('weather-switcher')
  await sw.getByRole('button', { name: 'Tokyo' }).click()
  await expect(sw.getByRole('button', { name: 'Tokyo' })).toHaveAttribute('aria-pressed', 'true')
  await p.screenshot({ path: 'test-results/weather-home.png' })
  expect(errors).toEqual([])
  await app.close()
})
