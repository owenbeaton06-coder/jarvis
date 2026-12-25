// Cross-platform continuity: the real website (in Chromium) and the real Mac app (Electron) signed
// in to one account on a local JARVIS server. Sign-in uses server/scripts/dev-auth.mjs, a local
// GoTrue-compatible stand-in, because Supabase itself cannot run here without Docker.
import { _electron as electron, chromium, expect, test, type Browser, type ElectronApplication, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

import { FEATURE_CATEGORIES, allFeatures } from '../../src/shared/features'

const root = join(import.meta.dirname, '../..')
const AUTH_PORT = 9998
const PORT = 8788
const SITE = `http://localhost:${PORT}`
const email = `owen.${Date.now()}@example.com`
const password = 'correct horse battery'
const procs: ChildProcess[] = []
let browser: Browser
let web: Page
let mac: ElectronApplication
let macPage: Page

function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  return { ...env, ...extra }
}
async function waitFor(url: string) {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`${url} did not start`)
}
const macCall = (method: string, ...args: unknown[]) => macPage.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)
const webCall = (method: string, ...args: unknown[]) => web.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)

test.beforeAll(async () => {
  const data = mkdtempSync(join(tmpdir(), 'jarvis-platform-'))
  procs.push(spawn('node', ['server/scripts/dev-auth.mjs'], { cwd: root, env: cleanEnv({ PORT: String(AUTH_PORT) }), stdio: 'ignore' }))
  await waitFor(`http://localhost:${AUTH_PORT}/auth/v1/.well-known/jwks.json`)
  procs.push(
    spawn('node', ['server/dist/index.js'], {
      cwd: root,
      env: cleanEnv({ SUPABASE_URL: `http://localhost:${AUTH_PORT}`, SUPABASE_ANON_KEY: 'dev-anon', JARVIS_MASTER_KEY: randomBytes(32).toString('base64'), DATABASE_URL: `pglite:${join(data, 'hub')}`, DATA_DIR: data, PORT: String(PORT), MODELS_DIR: join(root, 'resources/models'), WEB_ROOT: join(root, 'out/web'), RELEASES_DIR: join(root, 'server/releases'), JARVIS_COMPED_EMAILS: email }),
      stdio: 'ignore'
    })
  )
  await waitFor(`${SITE}/api/health`)
  browser = await chromium.launch()
  web = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
})
test.afterAll(async () => {
  await mac?.close().catch(() => undefined)
  await browser?.close()
  for (const p of procs) p.kill()
})

test('the public site works on desktop and phone, with real plans, downloads and an honest demo', async () => {
  await web.goto(SITE)
  await expect(web.getByRole('heading', { name: 'J.A.R.V.I.S.' })).toBeVisible()
  await web.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Pricing' }).click()
  await expect(web.getByText('JARVIS Ultra').first()).toBeVisible()
  await expect(web.getByText('$34.99').first()).toBeVisible() // from the server's plan configuration
  await web.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Download' }).click()
  const link = web.getByRole('link', { name: /Download for macOS/ })
  await expect(link).toBeVisible()
  const href = await link.getAttribute('href')
  const head = await fetch(SITE + href!, { method: 'GET', headers: { Range: 'bytes=0-0' } })
  expect(head.headers.get('content-type')).toBe('application/x-apple-diskimage')
  expect(Number(head.headers.get('content-length'))).toBeGreaterThan(100_000_000) // the real DMG
  await expect(web.getByText(/not yet notarized/)).toBeVisible() // honest about signing
  await expect(web.getByTestId('detected')).toContainText('Mac')
  await expect(web.getByTestId('tab-mac')).toContainText('This device')
  await expect(web.getByTestId('matrix')).toContainText('Control apps and files on your computer')
  // Every other platform: the right guide, and never a link to an installer that doesn't exist.
  await web.getByTestId('tab-windows').click()
  await expect(web.getByTestId('windows-status')).toContainText('Not available yet')
  await expect(web.locator('a[href^="/downloads/"]')).toHaveCount(0)
  for (const [ua, tab, text] of [
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', 'ios', 'Add to Home Screen'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36', 'android', 'Install app'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0', 'windows', 'Microsoft Edge']
  ] as const) {
    const ctx = await browser.newContext({ userAgent: ua, viewport: tab === 'windows' ? { width: 1280, height: 800 } : { width: 390, height: 844 }, hasTouch: tab !== 'windows' })
    const pg = await ctx.newPage()
    await pg.goto(SITE + '/download')
    await expect(pg.getByTestId(`panel-${tab}`)).toContainText(text)
    await expect(pg.getByTestId(`tab-${tab}`)).toContainText('This device')
    expect(await pg.evaluate(() => document.querySelector('.site')!.scrollWidth <= window.innerWidth), tab).toBe(true)
    await ctx.close()
  }
  await web.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Live demo' }).click()
  await expect(web.getByText('The live demo is offline right now')).toBeVisible() // no demo key in this test
  await web.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Docs' }).click()
  await expect(web.locator('article h1')).toHaveText('Getting started')
  await web.setViewportSize({ width: 390, height: 844 })
  for (const p of ['/', '/pricing', '/download', '/docs', '/demo', '/features']) {
    await web.goto(SITE + p)
    await web.waitForTimeout(150)
    expect(await web.evaluate(() => document.querySelector('.site')!.scrollWidth <= window.innerWidth), p).toBe(true)
  }
  await web.setViewportSize({ width: 1440, height: 900 })
})

test('signs up on the website and lands in the JARVIS interface', async () => {
  await web.goto(SITE + '/signup')
  await web.getByLabel('Name').fill('Owen')
  await web.getByLabel('Email').fill(email)
  await web.getByLabel('Password').fill(password)
  await web.getByRole('button', { name: 'Create account' }).click()
  await expect(web.getByText('Intelligence centre')).toBeVisible({ timeout: 20000 })
  // A new account has no AI key yet, so JARVIS opens AI Providers first.
  await expect(web.getByText('System config')).toBeVisible()
  await expect(web.getByText('Keys you enter here are encrypted on the JARVIS server', { exact: false })).toBeVisible()
  await web.keyboard.press('Escape')
  // Mac-only parts are not offered on the website.
  await expect(web.getByText('Diagnostics', { exact: true })).toHaveCount(0)
  await expect(web.getByTitle(/Voice message/)).toHaveCount(1) // voice works on the web too (browser mic)
  await expect(web.getByRole('button', { name: 'Talk to JARVIS' })).toBeVisible() // the JARVIS core
  const tools = (await webCall('tools.list')) as { name: string }[]
  expect(tools.map((t) => t.name)).not.toContain('shell_run')
})

test('creates a project and a task on the website', async () => {
  await web.getByRole('tab', { name: 'Projects' }).click()
  await web.getByPlaceholder('New project…').fill('Website relaunch')
  await web.getByPlaceholder('New project…').press('Enter')
  await web.getByPlaceholder('Add a task to this project…').fill('Write the launch post')
  await web.getByPlaceholder('Add a task to this project…').press('Enter')
  await expect(web.getByText('Write the launch post')).toBeVisible()
})

test('Mac sync is enforced by plan on the server: Free is refused, the comped account is allowed', async () => {
  const free = await fetch(`http://localhost:${AUTH_PORT}/auth/v1/signup`, { method: 'POST', body: JSON.stringify({ email: `free.${Date.now()}@example.com`, password }) }).then((r) => r.json())
  const r = await fetch(`${SITE}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${free.access_token}` } })
  expect(r.status).toBe(402)
  expect((await r.json()).error).toMatch(/JARVIS Plus/)
  expect((await fetch(`${SITE}/api/entitlements`, { headers: { Authorization: `Bearer ${free.access_token}` } }).then((x) => x.json())).plan).toBe('free')
  const token = await web.evaluate(() => JSON.parse(Object.entries(localStorage).find(([k]) => k.includes('auth-token'))![1] as string).access_token)
  expect((await fetch(`${SITE}/api/entitlements`, { headers: { Authorization: `Bearer ${token}` } }).then((x) => x.json())).plan).toBe('ultra')
})

test('the Mac app signs in to the same account and receives everything', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-platform-mac-'))
  mac = await electron.launch({ args: [join(root, 'out/main/index.js')], env: cleanEnv({ JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_SERVER_URL: SITE }) })
  for (let i = 0; i < 120 && !mac.windows().some((w) => !/#(orb|command)\b/.test(w.url()) && w.url() !== 'about:blank'); i++) await new Promise((r) => setTimeout(r, 250))
  macPage = mac.windows().find((w) => !/#(orb|command)\b/.test(w.url()) && w.url() !== 'about:blank') ?? (await mac.firstWindow())
  await macPage.waitForSelector('text=J.A.R.V.I.S.')
  // The Mac opens on the sign-in screen, and the main process refuses everything else until then.
  await expect(macPage.getByText('Sign in to your JARVIS account to continue.')).toBeVisible()
  await expect(macCall('tasks.list', 'open')).rejects.toThrow(/Sign in to your JARVIS account/)
  await expect(macCall('settings.update', { permissions: { shell_run: 'auto' } })).rejects.toThrow(/Sign in/)
  await macPage.getByLabel('Email').fill(email)
  await macPage.getByLabel('Password').fill('wrong password here')
  await macPage.getByRole('button', { name: 'Sign in' }).last().click()
  await expect(macPage.getByText('Email or password is incorrect.').first()).toBeVisible()
  await expect(macCall('tasks.list', 'open')).rejects.toThrow(/Sign in/)
  await macPage.getByLabel('Password').fill(password)
  await macPage.getByRole('button', { name: 'Sign in' }).last().click()
  await expect(macPage.getByText('Intelligence centre')).toBeVisible({ timeout: 20000 })
  await macCall('notes.add', { title: 'Written on the Mac', body: 'mac note' })
  if (await macPage.getByText('System config').isVisible()) await macPage.keyboard.press('Escape')
  await macPage.getByRole('button', { name: 'Settings (⌘,)' }).click()
  await macPage.locator('nav', { hasText: 'System config' }).getByRole('button', { name: 'Account', exact: true }).click()
  await expect(macPage.getByText('Synced', { exact: true })).toBeVisible({ timeout: 20000 })
  await expect.poll(async () => ((await macCall('tasks.list', 'open')) as { title: string }[]).map((t) => t.title), { timeout: 15000 }).toContain('Write the launch post')
  const projects = (await macCall('projects.list')) as { name: string; openTasks: number }[]
  expect(projects).toEqual([expect.objectContaining({ name: 'Website relaunch', openTasks: 1 })])
  const st = (await macCall('account.status')) as { email: string; name: string }
  expect(st.email).toBe(email)
  expect(st.name).toBe('Owen')
})

test('changes on the Mac appear on the website live', async () => {
  await web.getByRole('button', { name: 'More sections' }).click()
  await web.getByRole('menuitem', { name: /^Notes/ }).click()
  await expect(web.getByText('Written on the Mac', { exact: true })).toBeVisible({ timeout: 15000 })
  await macCall('notes.add', { title: 'Live from the Mac', body: 'hello browser' })
  await expect(web.getByText('Live from the Mac')).toBeVisible({ timeout: 15000 })
  // Preferences follow the account.
  await macCall('settings.update', { userName: 'Owen B', hotkey: 'Alt+K' })
  await expect.poll(async () => ((await webCall('settings.get')) as { userName: string }).userName, { timeout: 15000 }).toBe('Owen B')
  expect(((await webCall('settings.get')) as { hotkey: string }).hotkey).toBe('Alt+Space') // device setting stays on the Mac
})

test('contacts and their interactions sync both ways, including deletes', async () => {
  const names = async (c: typeof webCall) => ((await c('contacts.list')) as { name: string }[]).map((x) => x.name)
  const m = (await macCall('contacts.create', { name: 'Mac Friend', birthday: '--03-09', tags: ['hockey'] })) as { id: number }
  await macCall('contacts.addInteraction', { contactId: m.id, kind: 'call', occurredAt: '2026-12-01', summary: 'Season plans' })
  await expect.poll(() => names(webCall), { timeout: 15000 }).toContain('Mac Friend')
  const onWeb = ((await webCall('contacts.list')) as { id: number; name: string; tags: string[] }[]).find((x) => x.name === 'Mac Friend')!
  expect(onWeb.tags).toEqual(['hockey'])
  await expect.poll(async () => ((await webCall('contacts.get', onWeb.id)) as { interactions: { summary: string }[] }).interactions.map((i) => i.summary), { timeout: 15000 }).toEqual(['Season plans'])
  await webCall('contacts.create', { name: 'Web Friend' })
  await expect.poll(() => names(macCall), { timeout: 15000 }).toContain('Web Friend')
  await webCall('contacts.delete', onWeb.id)
  await expect.poll(() => names(macCall), { timeout: 15000 }).toEqual(['Web Friend'])
})

test('the website shows the Mac app’s own panels, sent by the Mac', async () => {
  // The Mac publishes its panels shortly after signing in; the website then shows the same ones.
  await expect.poll(async () => ((await webCall('systems.list').catch(() => [])) as unknown[]).length, { timeout: 40000 }).toBe(10)
  expect(await webCall('finance.overview')).toBeTruthy()
  expect(((await webCall('system.snapshot')) as { cpuLoad: number }).cpuLoad).toBeGreaterThanOrEqual(0)
  expect(await webCall('mirror.at')).toMatch(/^20\d\d-/)
  // Read-only: changes still have to be made in the Mac app.
  await expect(webCall('finance.createAccount', { name: 'x', kind: 'cash', currency: 'CAD' })).rejects.toThrow(/Mac app/)
  await web.reload()
  // No AI key in this test account, so Settings opens on load: close it.
  await expect(web.getByText('System config')).toBeVisible({ timeout: 20000 })
  await web.keyboard.press('Escape')
  await expect(web.getByText('Systems', { exact: true }).first()).toBeVisible({ timeout: 20000 })
  await expect(web.getByText(/Mac · /)).toBeVisible({ timeout: 20000 })
  await web.screenshot({ path: 'test-results/web-like-mac.png' })
})

test('the All Features button opens every feature’s real screen', async () => {
  test.setTimeout(480_000) // opens every feature, one after another; a busy Mac needs up to 5 s for each
  const errors: string[] = []
  web.on('pageerror', (e) => errors.push(e.message))
  await web.getByTestId('all-features').click()
  const hub = web.getByTestId('feature-hub')
  await expect(hub).toBeVisible()
  for (const c of FEATURE_CATEGORIES) await expect(hub.getByRole('region', { name: c.name })).toBeVisible()
  // Search, then open: Archive Centre is one click away.
  await hub.getByLabel('Search features').fill('archive')
  await hub.getByTestId('feature-intel-archive').click()
  await expect(hub).toBeHidden()
  await expect(web.getByText(/Archive Centre/i).first()).toBeVisible()
  // Favourites and recently used.
  await web.keyboard.press('Meta+k')
  await hub.getByRole('region', { name: 'Recently used' }).getByTestId('feature-intel-archive').waitFor()
  await hub.getByRole('button', { name: 'Add TickR to favourites' }).first().click()
  await hub.getByRole('button', { name: /^Favourites/ }).click()
  await expect(hub.getByRole('region', { name: 'Favourites' }).getByTestId('feature-tickr')).toBeVisible()
  await hub.getByRole('button', { name: /^All/ }).first().click()
  // Planned features are shown but can't be opened.
  await expect(hub.getByTestId('feature-bank-connections').first()).toBeDisabled()
  // Every live feature opens and the hub gets out of the way.
  for (const f of allFeatures().filter((x) => x.status === 'live')) {
    if (!(await hub.isVisible())) await web.keyboard.press('Meta+k')
    await hub.getByRole('region', { name: FEATURE_CATEGORIES.find((c) => c.id === f.category)!.name }).getByTestId(`feature-${f.id}`).click()
    await expect(hub, f.id).toBeHidden({ timeout: 15_000 })
    await web.waitForTimeout(150)
    for (let i = 0; i < 3; i++) await web.keyboard.press('Escape')
  }
  // Screens whose data lives on the Mac say so (this test Mac doesn't share its screens); anything else is a real fault.
  expect(errors.filter((e) => !/JARVIS Mac app/.test(e))).toEqual([])
  await web.keyboard.press('Meta+k')
  await web.screenshot({ path: 'test-results/feature-hub.png' })
  await web.keyboard.press('Escape')
  await expect(hub).toBeHidden()
})

test('with Look only on, the website reads operations, workflows, health and research, and can change nothing', async () => {
  const flow = (await macCall('ops.useTemplate', ((await import('../../src/shared/ops/flow')).TEMPLATES[0]).id)) as { id: number; name: string }
  await macCall('res.create', { title: 'Tide tables', goal: 'Compare two sources' })
  await macCall('settings.update', { remote: { access: 'view' } })
  await expect.poll(async () => webCall('ops.flows').then((x) => (x as unknown[]).length, (e) => (console.log('The Mac did not answer:', String(e).slice(0, 200)), 0)), { timeout: 60000 }).toBeGreaterThan(0)
  await web.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await web.keyboard.press('Meta+k')
  await web.getByTestId('feature-hub').getByLabel('Search features').fill('Operations')
  await web.getByTestId('feature-operations').first().click()
  await web.getByTestId('ops-tab-ops').click()
  await expect(web.getByTestId('look-only')).toBeVisible()
  await expect(web.getByTestId('ops-system')).toContainText('Processor', { timeout: 20000 })
  await web.screenshot({ path: 'test-results/web-operations.png' })
  await web.getByTestId('ops-tab-flows').click()
  await expect(web.getByTestId('flows-view')).toContainText(flow.name, { timeout: 20000 })
  await expect(web.getByTestId('flows-view').getByRole('button')).toHaveCount(0)
  await web.screenshot({ path: 'test-results/web-workflows.png' })
  await web.getByTestId('ops-tab-health').click()
  await expect(web.getByTestId('health-page')).toBeVisible({ timeout: 20000 })
  await expect(web.getByTestId('health-check-packages')).toHaveCount(0)
  await web.getByTestId('ops-tab-timeline').click()
  await expect(web.getByTestId('ops-timeline')).toBeVisible()
  // Nothing that changes or decides gets through, whatever the page asks.
  for (const [m, ...a] of [['ops.enableFlow', flow.id, true], ['ops.runFlow', flow.id, false], ['ops.command', 'create task x'], ['archive.emptyTrash'], ['res.create', { title: 'x' }]] as [string, ...unknown[]][]) await expect(webCall(m, ...a), m).rejects.toThrow()
  expect(((await macCall('ops.flows')) as { id: number; enabled: boolean }[]).find((f) => f.id === flow.id)?.enabled).toBe(false)
  await web.setViewportSize({ width: 390, height: 844 })
  await expect(web.getByTestId('m-view').getByTestId('ops-timeline')).toBeVisible()
  expect(await web.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await web.screenshot({ path: 'test-results/phone-timeline.png' })
  await web.getByTestId('m-view').getByRole('button', { name: 'Back', exact: true }).click()
  await expect(web.getByTestId('m-view')).toHaveCount(0)
  await web.setViewportSize({ width: 1440, height: 900 })
  await macCall('settings.update', { remote: { access: 'off' } })
})

test('a key entered on the Mac is shared with the account but never shown to the browser', async () => {
  await macCall('secrets.set', 'tavily', 'tvly-e2e-abcdefghijklmnop4321')
  await expect.poll(async () => ((await webCall('secrets.status')) as { name: string; configured: boolean; hint: string }[]).find((s) => s.name === 'tavily'), { timeout: 15000 }).toMatchObject({ configured: true, hint: '4321' })
  const leaked = await web.evaluate(async () => {
    const { data } = await (window as any).jarvis.call('account.status')
    return JSON.stringify(data ?? '') + document.body.innerText
  })
  expect(leaked).not.toContain('tvly-e2e-abcdefghijklmnop')
  // The plaintext export needs a device credential, which the browser does not have.
  const status = await web.evaluate(async () => {
    const token = JSON.parse(Object.entries(localStorage).find(([k]) => k.includes('auth-token'))![1] as string).access_token
    return (await fetch('/api/secrets/export', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })).status
  })
  expect(status).toBe(403)
})

test('works at phone size without horizontal scrolling', async () => {
  await web.setViewportSize({ width: 390, height: 844 })
  await expect(web.getByRole('navigation', { name: 'Sections' })).toBeVisible()
  for (const tab of ['Home', 'Intelligence', 'Memory', 'More']) {
    await web.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: tab, exact: true }).click({ timeout: 8000 })
    expect(await web.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  await web.screenshot({ path: 'test-results/web-mobile.png' })
  await web.getByTestId('all-features').click()
  await expect(web.getByTestId('feature-hub')).toBeVisible()
  expect(await web.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await web.waitForTimeout(400)
  await web.screenshot({ path: 'test-results/feature-hub-phone.png' })
  await web.getByTestId('feature-hub').getByTestId('feature-science-cosmos').first().click()
  await expect(web.getByTestId('m-view')).toBeVisible()
  await web.getByRole('button', { name: 'Back' }).first().click()
  await web.setViewportSize({ width: 1440, height: 900 })
  await web.screenshot({ path: 'test-results/web-desktop.png' })
})

test('signing out of the Mac locks it again; signing back in restores everything', async () => {
  await macCall('account.signOut')
  await expect(macPage.getByText('Sign in to your JARVIS account to continue.')).toBeVisible({ timeout: 10000 })
  await expect(macCall('notes.list')).rejects.toThrow(/Sign in/)
  await macPage.getByLabel('Email').fill(email)
  await macPage.getByLabel('Password').fill(password)
  await macPage.getByRole('button', { name: 'Sign in' }).last().click()
  await expect(macPage.getByText('Intelligence centre')).toBeVisible({ timeout: 20000 })
  expect(((await macCall('notes.list')) as { title: string }[]).map((n) => n.title)).toContain('Live from the Mac')
})

test('signing out of the website returns to the sign-in screen', async () => {
  await webCall('account.signOut').catch(() => undefined)
  await expect(web.getByRole('button', { name: 'Sign in' }).last()).toBeVisible({ timeout: 10000 })
  expect(new URL(web.url()).pathname).toBe('/signin')
})
