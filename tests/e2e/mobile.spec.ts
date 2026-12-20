// JARVIS on a phone, end to end: the built website at iPhone size, the real server, and the real Mac app
// answering requests from the phone. Chromium stands in for Safari, so iOS-only behaviour (Home Screen
// install, web push delivery, the iPhone keyboard) still needs a check on a real iPhone: docs/MOBILE.md.
import { _electron as electron, chromium, devices, expect, test, type Browser, type BrowserContext, type ElectronApplication, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error plain JavaScript
import { check } from '../../scripts/deploy.mjs'

const root = join(import.meta.dirname, '../..')
const AUTH = 9997, PORT = 8789
const SITE = `http://localhost:${PORT}`
const email = `phone.${Date.now()}@example.com`, password = 'correct horse battery'
const data = mkdtempSync(join(tmpdir(), 'jarvis-mobile-'))
const webRoot = join(data, 'web')
const procs: ChildProcess[] = []
const errors: string[] = []
let browser: Browser, ctx: BrowserContext, page: Page, mac: ElectronApplication
const env = (extra: Record<string, string>) => ({ ...(Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>), ...extra })
const up = async (url: string) => {
  for (let i = 0; i < 100; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`${url} did not start`)
}
const nav = (name: string) => page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name, exact: true })
const shot = (name: string) => page.screenshot({ path: `test-results/m-${name}.png` })
const noSideScroll = async (where: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.m-root')!.scrollWidth <= innerWidth), where).toBe(true)

test.describe.configure({ mode: 'serial', timeout: 60_000 })
test.beforeAll(async () => {
  cpSync(join(root, 'out/web'), webRoot, { recursive: true })
  procs.push(spawn('node', ['server/scripts/dev-auth.mjs'], { cwd: root, env: env({ PORT: String(AUTH) }), stdio: 'ignore' }))
  await up(`http://localhost:${AUTH}/auth/v1/.well-known/jwks.json`)
  procs.push(spawn('node', ['server/dist/index.js'], { cwd: root, stdio: 'ignore', env: env({ SUPABASE_URL: `http://localhost:${AUTH}`, SUPABASE_ANON_KEY: 'dev', JARVIS_MASTER_KEY: randomBytes(32).toString('base64'), DATABASE_URL: `pglite:${join(data, 'hub')}`, DATA_DIR: data, PORT: String(PORT), MODELS_DIR: join(root, 'resources/models'), WEB_ROOT: webRoot, JARVIS_COMPED_EMAILS: email }) }))
  await up(`${SITE}/api/health`)
  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
  ctx = await browser.newContext({ ...devices['iPhone 15'], permissions: ['microphone'] })
  page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.stack ?? e.message))
  page.on('dialog', (d) => void d.accept())
})
test.afterAll(async () => {
  await mac?.close().catch(() => undefined)
  await browser?.close()
  for (const p of procs) p.kill()
})

test('signs in to the phone interface: five sections, all reachable, nothing cut off', async () => {
  await page.goto(SITE + '/signup')
  await page.getByLabel('Name').fill('Owen')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByTestId('mobile')).toBeVisible({ timeout: 20000 })
  // A new account has no AI key yet, so Settings opens first, full screen.
  await expect(page.getByText('AI Providers').first()).toBeVisible()
  await shot('settings')
  await page.getByTitle('Close (Esc)').click()
  await expect(page.getByTestId('m-home')).toContainText('Owen')
  await shot('home')
  for (const s of ['Intelligence', 'Memory', 'More', 'Home']) {
    await nav(s).click()
    await expect(nav(s)).toHaveAttribute('aria-current', 'page')
    await shot(s.toLowerCase())
    await noSideScroll(s)
  }
  // Every tab is at least 44 points high, and fields are 16px (below that, iPhone zooms the page).
  for (const s of ['Home', 'Intelligence', 'Voice', 'Memory', 'More']) expect((await nav(s).boundingBox())!.height, s).toBeGreaterThanOrEqual(44)
  await nav('Intelligence').click()
  expect(await page.locator('input').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16)
})

test('chat opens ready to type, and the account is the same one everywhere', async () => {
  await nav('Home').click()
  await page.getByTestId('m-ask').click()
  await expect(page.getByTestId('m-chat').locator('textarea')).toBeFocused()
  await noSideScroll('chat')
  await shot('chat')
  await page.getByRole('button', { name: 'Close chat' }).click()
  await page.evaluate(() => (window as any).jarvis.call('tasks.add', { title: 'From the phone' }))
  await expect(page.getByTestId('m-home')).toContainText('From the phone')
})

test('voice: one tap records with a clear status, a pause ends it, the words are sent, and it can be discarded', async () => {
  const sent: string[] = []
  await page.route('**/api/rpc', async (route) => {
    const b = route.request().postDataJSON() as { method: string; args: unknown[] }
    if (b.method === 'voice.transcribe') return route.fulfill({ json: { result: { text: 'What is on my list?' } } })
    if (b.method === 'chat.send') {
      sent.push(String(b.args[0]))
      return route.fulfill({ json: { result: { conversationId: 1 } } })
    }
    return route.continue()
  })
  await nav('Voice').click()
  await expect(page.getByTestId('m-recording')).toContainText('Recording 0:0')
  await shot('voice-recording')
  await page.getByRole('button', { name: 'Discard recording' }).click()
  await expect(page.getByTestId('m-recording')).toHaveCount(0)
  expect(sent).toEqual([])
  await nav('Voice').click()
  await expect(page.getByTestId('m-recording')).toBeVisible()
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: 'Finish speaking' }).click()
  await expect.poll(() => sent).toEqual(['What is on my list?'])
  await page.unroute('**/api/rpc')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await shot('voice')
})

test('works sideways', async () => {
  await nav('Home').click()
  await page.setViewportSize({ width: 852, height: 393 })
  await page.waitForTimeout(500)
  await shot('landscape')
  expect(errors).toEqual([])
  await expect(page.getByTestId('mobile')).toBeVisible()
  const n = (await page.getByRole('navigation', { name: 'Sections' }).boundingBox())!
  expect(n.width).toBeLessThan(120) // a side rail
  await noSideScroll('landscape')
  await shot('landscape')
  await page.setViewportSize(devices['iPhone 15'].viewport)
})

test('the phone asks the real Mac: offline, switched off, then look only', async () => {
  await nav('More').click()
  await page.getByRole('button', { name: /^My Mac/ }).click()
  await expect(page.getByTestId('m-mac')).toContainText('Offline')
  await expect(page.evaluate(() => (window as any).jarvis.call('mac.view', 'system_status'))).rejects.toThrow(/nothing was done/)

  mac = await electron.launch({ args: [join(root, 'out/main/index.js')], env: env({ JARVIS_USER_DATA: join(data, 'mac'), JARVIS_NO_MIC: '1', JARVIS_SERVER_URL: SITE }) })
  let w: Page | undefined
  for (let i = 0; i < 120 && !w; i++) {
    w = mac.windows().find((x) => !/#(orb|command)\b/.test(x.url()) && x.url() !== 'about:blank')
    if (!w) await new Promise((r) => setTimeout(r, 250))
  }
  await w!.getByLabel('Email').fill(email)
  await w!.getByLabel('Password').fill(password)
  await w!.getByRole('button', { name: 'Sign in' }).last().click()
  await expect(w!.getByText('Intelligence centre')).toBeVisible({ timeout: 20000 })

  // Online, but off until it is allowed on the Mac itself; the phone cannot change that.
  await expect(page.getByTestId('m-mac')).toContainText('turned off', { timeout: 15000 })
  await expect(page.evaluate(() => (window as any).jarvis.call('mac.view', 'system_status'))).rejects.toThrow(/does not accept requests/)
  await page.evaluate(() => (window as any).jarvis.call('settings.update', { remote: { access: 'actions' } }))
  await page.waitForTimeout(1000)
  expect(await w!.evaluate(() => (window as any).jarvis.call('settings.get').then((s: any) => s.remote.access))).toBe('off')

  if (await w!.getByText('System config').isVisible()) await w!.keyboard.press('Escape')
  await w!.getByRole('button', { name: 'Settings (⌘,)' }).click()
  await w!.locator('nav', { hasText: 'System config' }).getByRole('button', { name: 'Account', exact: true }).click()
  await w!.getByTestId('remote-access').getByRole('button', { name: 'Look only' }).click()
  await w!.getByTestId('remote-access').scrollIntoViewIfNeeded()
  await w!.waitForTimeout(400)
  await w!.screenshot({ path: 'test-results/m-mac-setting.png' })
  await expect(page.getByTestId('m-mac')).toContainText('look only', { timeout: 10000 })
  await page.getByRole('button', { name: 'Status', exact: true }).click()
  await expect(page.getByTestId('m-mac-out')).toContainText('CPU load', { timeout: 30000 })
  await shot('mac')
  // What it did is in the Mac's own log.
  await expect.poll(() => w!.evaluate(() => (window as any).jarvis.call('activity.list').then((a: any[]) => a.some((x) => x.tool === 'system_status' && x.status === 'ok')))).toBe(true)
  // Every action needs an OK on the phone; looking does not.
  const tools = (await page.evaluate(() => (window as any).jarvis.call('tools.list'))) as { name: string; mode: string }[]
  expect(tools.find((t) => t.name === 'mac_open_app')?.mode).toBe('ask')
  expect(tools.find((t) => t.name === 'mac_system_status')?.mode).toBe('auto')
  await mac.close()
  await expect(page.getByTestId('m-mac')).toContainText('Offline', { timeout: 10000 })
})

test('notifications and install pages say what this device can do', async () => {
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: /^Notifications/ }).click()
  // An iPhone browser tab: push needs the Home Screen app.
  await expect(page.getByTestId('m-push')).toContainText('Home Screen')
  await page.waitForTimeout(400)
  await shot('push')
  await page.getByRole('button', { name: 'Show me how' }).click()
  await expect(page.getByTestId('m-install')).toContainText('Add to Home Screen')
  await page.getByRole('button', { name: 'Back' }).click()
})

test('installs as JARVIS, opens offline with an honest message, keeps no account data, and updates when asked', async () => {
  // The deploy script's own live check: only HTTPS is missing on a local server.
  expect((await check(SITE)).filter((r: { ok: boolean }) => !r.ok).map((r: { name: string }) => r.name)).toEqual(['secure address (HTTPS)'])
  const m = await fetch(SITE + '/manifest.webmanifest').then((r) => r.json())
  expect(m).toMatchObject({ name: 'JARVIS', display: 'standalone', start_url: '/app' })
  for (const i of m.icons) expect((await fetch(SITE + i.src)).headers.get('content-type')).toBe('image/png')
  const html = readFileSync(join(webRoot, 'index.html'), 'utf8')
  for (const [, href] of html.matchAll(/(?:apple-touch-icon|startup-image)"[^>]*href="([^"]+)"/g)) expect((await fetch(SITE + href)).headers.get('content-type'), href).toBe('image/png')
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await page.reload()
  await expect(page.getByTestId('mobile')).toBeVisible()
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat())
  expect(cached).toContain('/app')
  expect(cached.filter((p) => p.startsWith('/api'))).toEqual([])
  await ctx.setOffline(true)
  await page.reload()
  await expect(page.getByTestId('offline')).toContainText('You’re offline')
  await shot('offline')
  await ctx.setOffline(false)
  await expect(page.getByTestId('mobile')).toBeVisible({ timeout: 20000 })
  // A new version is deployed: it waits until the user accepts it.
  writeFileSync(join(webRoot, 'sw.js'), readFileSync(join(webRoot, 'sw.js'), 'utf8').replace(/jarvis-[0-9a-f]{12}/, 'jarvis-ffffffffffff'))
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r!.update()).then(() => undefined))
  await expect(page.getByTestId('pwa-update')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'Update', exact: true }).click()
  await expect.poll(() => page.evaluate(() => caches.keys()).catch(() => []), { timeout: 15000 }).toEqual(['jarvis-ffffffffffff'])
  await expect(page.getByTestId('mobile')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('pwa-update')).toHaveCount(0)
  expect(errors).toEqual([])
})
