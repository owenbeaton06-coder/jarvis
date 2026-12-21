// The redesigned header in a throwaway profile: the mode switcher sits in the exact centre of the window,
// all three modes switch, the right side holds only Mic / clock / Settings / All Features, and every
// control that left the header is still reachable from the clock's system status panel.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-header-e2e-'))
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
})

const centreOffset = async () => {
  const box = (await page.getByTestId('mode-nav').boundingBox())!
  const width = await page.evaluate(() => window.innerWidth)
  return Math.abs(box.x + box.width / 2 - width / 2)
}

test('modes are centred on the whole window at desktop and minimum widths, and all three switch', async () => {
  expect(await centreOffset()).toBeLessThan(1)
  const nav = page.getByTestId('mode-nav')
  await expect(nav.getByRole('button')).toHaveText(['Standby', 'Voice', 'Nexus'])
  for (const m of ['Voice', 'Nexus', 'Standby']) {
    await nav.getByRole('button', { name: m }).click()
    await expect(nav.getByRole('button', { name: m })).toHaveAttribute('data-active', 'true')
    expect(await centreOffset()).toBeLessThan(1)
  }
  await page.setViewportSize({ width: 1180, height: 760 }) // the window's minimum size
  expect(await centreOffset()).toBeLessThan(1)
  // nothing overlaps: brand ends before the switcher, the right cluster starts after it
  const nb = (await nav.boundingBox())!
  const brand = (await page.locator('header h1').first().boundingBox())!
  const mic = (await page.getByRole('button', { name: /Turn microphone/ }).boundingBox())!
  expect(brand.x + brand.width).toBeLessThan(nb.x)
  expect(mic.x).toBeGreaterThan(nb.x + nb.width)
  await page.setViewportSize({ width: 1600, height: 1000 })
})

test('the right side keeps only Mic, clock, Settings and All Features — each works', async () => {
  const header = page.locator('header').first()
  await expect(header.getByRole('button', { name: /Turn microphone/ })).toBeEnabled()
  await expect(header.getByRole('button', { name: 'Wi-Fi' })).toHaveCount(0)
  await expect(header.getByRole('button', { name: 'Open JARVIS Vision' })).toHaveCount(0)
  await header.getByTestId('open-settings').click()
  await expect(page.getByText('System config')).toBeVisible()
  await page.keyboard.press('Escape')
  await header.getByTestId('all-features').click()
  await expect(page.getByTestId('feature-contacts').first()).toBeVisible()
  await page.keyboard.press('Escape')
})

test('moved controls live in the system status panel and still work', async () => {
  await page.getByTestId('system-status').click()
  const panel = page.getByRole('dialog', { name: 'System status' })
  await expect(panel).toContainText(/Online|Offline/)
  await expect(panel).toContainText('AI provider')
  await expect(panel).toContainText('Wake word')
  await expect(panel.getByRole('button', { name: 'Transparent Mode' })).toBeVisible()
  await panel.getByTestId('open-command').click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId('command-centre')).toBeVisible()
  await page.getByTestId('system-status').click()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  expect(errors).toEqual([])
})
