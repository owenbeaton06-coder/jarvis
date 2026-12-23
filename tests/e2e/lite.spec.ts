// Lighter animations: the top-bar toggle switches modes instantly, persists, and lowers JARVIS's own CPU
// use on the home screen (measured with Electron's process metrics, isolated profile).
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
test.setTimeout(150_000)

async function cpu(seconds: number): Promise<number> {
  // Average CPU% of all JARVIS processes (renderer, GPU, main) over the window.
  const sample = () => app.evaluate(({ app: a }) => a.getAppMetrics().reduce((s, m) => s + m.cpu.percentCPUUsage, 0))
  await sample()
  const vals: number[] = []
  for (let i = 0; i < seconds; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    vals.push(await sample())
  }
  return vals.reduce((a, b) => a + b, 0) / vals.length
}

test('the toggle switches between normal and lighter animations and lighter uses less CPU', async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-lite-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  const toggle = page.getByTestId('animation-toggle')
  await expect(toggle).toHaveText(/Full/)
  await page.waitForTimeout(4000)
  const full = await cpu(12)
  await toggle.click()
  await expect(toggle).toHaveText(/Lite/)
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.perf)).toBe('lite')
  // No glass blur anywhere in lighter mode.
  expect(await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => getComputedStyle(e).backdropFilter !== 'none').length)).toBe(0)
  await page.waitForTimeout(3000)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  const lite = await cpu(12)
  console.log(`JARVIS CPU (all processes): normal ${full.toFixed(1)}% → lighter ${lite.toFixed(1)}%`)
  expect(lite).toBeLessThan(full)
  // Persists, and switches back.
  expect((await page.evaluate(() => (window as any).jarvis.call('settings.get'))).appearance.lite).toBe(true) // eslint-disable-line @typescript-eslint/no-explicit-any
  await toggle.click()
  await expect(toggle).toHaveText(/Full/)
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.perf)).toBe('full')
  expect(errors).toEqual([])
  await app.close()
})
