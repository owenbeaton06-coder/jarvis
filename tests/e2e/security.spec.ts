// The Cybersecurity Centre in the real app, in a throwaway profile, against stand-ins for the outside services.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EMAIL, FAKE, fakeSecurity, HIBP, LEAKED } from '../fixtures/fakeSecurity'

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-sec-e2e-'))
const proj = mkdtempSync(join(tmpdir(), 'jarvis-sec-proj-'))
const w = fakeSecurity()
const shots = process.env.SEC_SHOTS
const call = <T = any>(m: string, ...a: unknown[]) => page.evaluate(([x, y]) => (window as any).jarvis.call(x, ...(y as unknown[])), [m, a] as const) as Promise<T>
const shot = async (n: string) => { if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${n}.png`) }) } }
const go = async (p: string) => { await page.getByTestId(`sec-nav-${p}`).click(); await expect(page.getByTestId(`sec-page-${p}`)).toBeVisible() }
const idle = () => expect.poll(async () => (await call('sec.overview')).running, { timeout: 90_000 }).toBeNull()

test.describe.configure({ mode: 'serial' })
test.setTimeout(150_000)
test.beforeAll(async () => {
  const url = await w.listen()
  execFileSync('git', ['-C', proj, 'init', '-q'])
  mkdirSync(join(proj, 'src'))
  writeFileSync(join(proj, 'src/app.ts'), `const k = '${FAKE.github}'\n`)
  writeFileSync(join(proj, 'loose.txt'), `${FAKE.aws}\n`)
  execFileSync('git', ['-C', proj, 'add', 'src/app.ts'])
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_SECURITY_URL: url, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('cybersecurity centre')
  await page.locator('[data-testid^="feature-"][data-testid$="-security"]').first().click()
})
test.afterAll(async () => { await app?.close(); w.close(); for (const d of [dataDir, proj]) rmSync(d, { recursive: true, force: true }) })

test('starts as unknown, then checks this Mac for real', async () => {
  await expect(page.getByTestId('sec-core')).toHaveAccessibleName('Security not checked yet')
  await shot('0-empty')
  await page.getByTestId('sec-check').click()
  await idle()
  await expect(page.getByTestId('sec-core')).toHaveAccessibleName(/Security score \d+ out of 100/)
  await go('devices')
  await expect(page.getByTestId('sec-check-filevault')).toBeVisible()
  await expect(page.getByTestId('sec-checks')).toContainText(/\d of 9 on/)
  await shot('1-devices')
})
test('a folder is checked, a key is found but never shown, and .gitignore changes only after approval', async () => {
  await call('sec.addFolder', proj)
  await call('sec.check', ['folders'])
  await go('credentials')
  await expect(page.getByTestId('sec-exposure')).toHaveCount(2)
  await expect(page.getByTestId('sec-exposed')).toContainText('GitHub token in src/app.ts')
  expect(await page.content()).not.toContain(FAKE.github.slice(6))
  await page.getByTestId('sec-gitignore').click()
  await expect(page.getByTestId('sec-approvals')).toContainText('Keep loose.txt out of git?')
  expect(readdirSync(proj)).not.toContain('.gitignore')
  await shot('2-approval')
  await page.getByTestId('sec-approve').click()
  await expect(page.getByTestId('sec-approvals')).toHaveCount(0)
  expect(readFileSync(join(proj, '.gitignore'), 'utf8')).toBe('/loose.txt\n')
  await expect(page.getByTestId('sec-exposure')).toHaveCount(1)
})
test('checks a password and an address', async () => {
  await page.getByTestId('sec-pw-in').fill(LEAKED)
  await page.getByTestId('sec-pw-go').click()
  await expect(page.getByTestId('sec-pw-out')).toContainText('4,821 times')
  await expect(page.getByTestId('sec-pw-in')).toHaveValue('')
  await page.getByTestId('sec-email').fill(EMAIL)
  await page.getByTestId('sec-email-add').click()
  await expect(page.getByTestId('sec-emails')).toContainText('al••••@mail.test')
  await page.getByTestId('sec-key-hibp').fill(HIBP)
  await page.getByTestId('sec-key-hibp-save').click()
  await expect(page.getByTestId('sec-exposed')).toContainText('ShopTest leaked details of al••••@mail.test', { timeout: 20_000 })
  await shot('3-credentials')
})
test('accounts: your answers and what GitHub says are kept apart', async () => {
  await go('accounts')
  await page.getByTestId('sec-add-go').click()
  await page.getByTestId('sec-chk-google-mfa').getByTestId('no').click()
  await expect(page.getByTestId('sec-chk-google-mfa')).toContainText('You said so')
  await page.getByTestId('sec-key-github').fill(FAKE.github)
  await page.getByTestId('sec-key-github-save').click()
  await expect(page.getByTestId('sec-chk-github-mfa')).toContainText('Read from GitHub', { timeout: 20_000 })
  await expect(page.getByTestId('sec-chk-github-mfa').getByTestId('yes')).toHaveCount(0)
  await shot('4-accounts')
})
test('permissions, network, threats and an incident from finding to report', async () => {
  await go('permissions')
  await expect(page.getByTestId('sec-oauth')).toContainText('Google')
  await shot('5-permissions')
  await go('network')
  await expect(page.getByTestId('sec-lists')).toBeVisible()
  await shot('6-network')
  await go('threats')
  const t = page.getByTestId('sec-threat').filter({ hasText: 'left in code' })
  await expect(t).toContainText('Verified fact')
  await t.getByText('Why it was flagged').click()
  await shot('7-threats')
  await t.getByTestId('sec-open-incident').click()
  await expect(page.getByTestId('sec-plan')).toContainText('Stop the damage')
  await page.getByTestId('sec-step-rotate').click()
  await expect(page.getByTestId('sec-step-rotate')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('sec-report').click()
  await expect(page.getByTestId('sec-report-view')).toContainText('Verified facts')
  await shot('8-incident')
})
test('connections, reports, settings and the overview', async () => {
  await go('map')
  const n = page.getByTestId('sec-map').getByRole('button', { name: /^credential:/ }).first()
  await n.click()
  await expect(page.getByTestId('sec-explain')).toBeVisible()
  await shot('9-map')
  await go('reports')
  await page.getByTestId('sec-make-weekly').click()
  await expect(page.getByTestId('sec-report-view')).toContainText('What JARVIS could not see')
  await expect(page.getByTestId('sec-audit')).toContainText('Sealed, unchanged')
  await shot('10-reports')
  await go('settings')
  await page.getByTestId('sec-set-weekly').click()
  await expect.poll(async () => (await call('sec.settings')).weekly).toBe(false)
  await shot('11-settings')
  await go('overview')
  await expect(page.getByTestId('sec-stat-exposed')).toContainText('3')
  await page.getByTestId('sec-part-credentials').focus()
  await expect(page.getByTestId('sec-part')).toContainText('exposures to deal with')
  await shot('12-overview')
})
test('fits a narrow window, and nothing broke on the way', async () => {
  for (const width of [1100, 700]) {
  await page.setViewportSize({ width, height: 900 })
  for (const p of ['overview', 'accounts', 'credentials', 'devices', 'permissions', 'network', 'threats', 'incidents', 'reports', 'settings']) {
    await go(p)
    const over = await page.getByTestId('sec-scroll').evaluate((e) => e.scrollWidth - e.clientWidth)
    expect(over, `${p} at ${width}`).toBeLessThanOrEqual(1)
  }
  await shot(`13-narrow-${width}`)
  }
  expect(errors).toEqual([])
})
