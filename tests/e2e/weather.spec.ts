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
  // Fixed Open-Meteo replies, in its real shape, so the test does not depend on the connection.
  await app.evaluate(() => {
    const real = globalThis.fetch
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const u = String(input)
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
      if (u.includes('geocoding-api.open-meteo.com')) return json({ results: [{ name: 'Paris', admin1: 'Île-de-France', country: 'France', latitude: 48.85341, longitude: 2.3488, timezone: 'Europe/Paris' }, { name: 'Gravenhurst', admin1: 'Ontario', country: 'Canada', latitude: 44.91681, longitude: -79.36633, timezone: 'America/Toronto' }].filter((r) => u.toLowerCase().includes(r.name.toLowerCase())) })
      if (u.includes('api.open-meteo.com')) {
        const time = Array.from({ length: 48 }, (_, i) => `2026-12-${19 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`)
        return json({ current: { time: '2026-12-19T10:15', temperature_2m: 3.4, relative_humidity_2m: 60, apparent_temperature: 1, is_day: 1, weather_code: 61, wind_speed_10m: 12 }, hourly: { time, temperature_2m: time.map((_, i) => i % 9), weather_code: time.map(() => 3) }, daily: { temperature_2m_max: [6, 5], temperature_2m_min: [-2, 0], precipitation_probability_max: [40, 10] } })
      }
      return real(input, init)
    }) as typeof fetch
  })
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
  await p.getByTestId('place-results').getByRole('option', { name: /Paris.*France/ }).first().click()
  await expect(cities).toHaveCount(4)
  await p.getByRole('button', { name: 'Remove New York' }).click()
  await expect(cities).toHaveCount(3)
  // Viewing another city leaves home (and so local time) alone.
  expect(await p.evaluate(() => (window as any).jarvis.call('settings.get').then((s: any) => s.location.name))).toBe('Toronto')
  await p.getByRole('button', { name: /^Home$/ }).first().click()
  await p.screenshot({ path: 'test-results/weather-home.png' })
  const sw = p.getByTestId('weather-switcher')
  // All saved cities show their temperature together, without choosing one.
  await expect(sw.locator('[aria-pressed]')).toHaveCount(3)
  for (const city of ['Toronto', 'Tokyo', 'Paris']) await expect(sw.locator('[aria-pressed]', { hasText: city })).toContainText('°', { timeout: 20000 })
  await sw.locator('[aria-pressed]', { hasText: 'Tokyo' }).click()
  await expect(sw.locator('[aria-pressed]', { hasText: 'Tokyo' })).toHaveAttribute('aria-pressed', 'true')
  await p.screenshot({ path: 'test-results/weather-home.png' })
  // Search and switch without leaving the chronometer.
  const find = p.getByTestId('chrono-search')
  await find.getByRole('button', { name: 'Search another place' }).click()
  await find.getByLabel('Add a city').pressSequentially('deuro doumer', { delay: 30 })
  // A misspelt name still finds the place, with no Enter needed.
  await expect(p.getByTestId('place-results').getByRole('option').first()).toContainText('Douro-Dummer')
  await expect(p.getByTestId('place-results').getByRole('option').first()).toContainText('Ontario')
  await p.screenshot({ path: 'test-results/chrono-search.png' })
  await find.getByLabel('Add a city').press('Enter')
  await expect(p.getByTestId('place-results')).toHaveCount(0)
  const town = sw.locator('[aria-pressed]', { hasText: 'Douro-Dummer' })
  await expect(town).toHaveAttribute('aria-pressed', 'true')
  await expect(town).toContainText('3°')
  await p.screenshot({ path: 'test-results/chrono-added.png' })
  await sw.locator('[aria-pressed]', { hasText: 'Toronto' }).click()
  await expect(town).toHaveAttribute('aria-pressed', 'false')
  await town.hover()
  await sw.getByRole('button', { name: 'Remove Douro-Dummer' }).click()
  await expect(town).toHaveCount(0)
  expect(errors).toEqual([])
  await app.close()
})
