// Notion Intelligence in the real app, in a throwaway profile, against a stand-in for Notion on this Mac.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { block, ID, sampleWorkspace } from '../fixtures/fakeNotion'

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-nt-e2e-'))
const w = sampleWorkspace()
const shots = process.env.NT_SHOTS
const call = <T = any>(m: string, ...a: unknown[]) => page.evaluate(([x, y]) => (window as any).jarvis.call(x, ...(y as unknown[])), [m, a] as const) as Promise<T>
const shot = async (n: string) => { if (shots) await page.screenshot({ path: join(shots, `${n}.png`) }) }
const go = async (p: string) => { await page.getByTestId(`nt-nav-${p}`).click(); await expect(page.getByTestId(`nt-page-${p}`)).toBeVisible() }
const idle = () => expect.poll(async () => { const o = await call('nt.overview'); return !o.progress.running && !!o.lastFull }, { timeout: 90_000 }).toBe(true)

test.describe.configure({ mode: 'serial' })
test.setTimeout(150_000)
test.beforeAll(async () => {
  const url = await w.listen()
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE' && k !== 'NOTION_TOKEN') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NOTION_URL: url, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('notion intelligence')
  await page.locator('[data-testid^="feature-"][data-testid$="-notion"]').first().click()
})
test.afterAll(async () => { await app?.close(); w.close(); rmSync(dataDir, { recursive: true, force: true }) })

test('says plainly that nothing is connected, and rejects a bad token without keeping it', async () => {
  await expect(page.getByTestId('nt-status')).toHaveText('Not connected')
  await expect(page.getByTestId('nt-connect')).toContainText('Read content')
  await shot('1-connect')
  await page.getByTestId('nt-token').fill('ntn_wrong')
  await page.getByTestId('nt-connect-go').click()
  await expect(page.getByText(/rejected the token/).first()).toBeVisible()
  expect((await call('nt.overview')).connected).toBe(false)
})
test('connects, reads the shared pages and shows the workspace', async () => {
  await page.getByTestId('nt-token').fill(w.token)
  await page.getByTestId('nt-connect-go').click()
  await expect(page.getByTestId('nt-status')).toHaveText('Connected to Test Workspace', { timeout: 30_000 })
  await idle()
  await go('overview')
  await expect(page.getByTestId('nt-stat-pages')).toContainText('13')
  await expect(page.getByTestId('nt-stat-dbs')).toContainText('3')
  await expect(page.getByTestId('nt-edited')).toContainText('Ideas')
  await expect(page.locator('body')).not.toContainText('Private diary')
  await expect(page.locator('body')).not.toContainText(w.token)
  expect(JSON.stringify([await call('nt.overview'), await call('nt.diagnose'), await call('plugins.list')])).not.toContain(w.token)
  await shot('2-overview')
})
test('answers with facts, pages and separate conclusions', async () => {
  await go('ask')
  const ask = async (q: string) => { await page.getByTestId('nt-query').fill(q); await page.getByTestId('nt-ask').click(); await expect(page.getByTestId('nt-answer')).toBeVisible() }
  await ask('What information in Notion should I prioritise?')
  await expect(page.getByTestId('nt-conclusions')).toContainText('Start with “Write ticket page”: 3 days overdue, marked High.')
  await shot('3-prioritise')
  await ask('When does the harbour close?')
  await expect(page.getByTestId('nt-facts')).toContainText('closes at nine in the evening')
  await expect(page.getByTestId('nt-sources')).toContainText('Meeting notes')
  await ask('Find connections between my different projects.')
  await expect(page.getByTestId('nt-conclusions')).toContainText('both connect to “Launch two products”')
  await shot('4-connections-answer')
})
test('finds by meaning and by kind', async () => {
  await go('overview')
  await go('ask')
  await page.getByTestId('nt-query').fill('gadget for looking after vegetables')
  await page.getByTestId('nt-search').click()
  await expect(page.getByTestId('nt-results')).toContainText('Garden Robot')
  await expect(page.getByTestId('nt-results')).toContainText('Close in meaning')
  await shot('5-search')
  await page.getByRole('button', { name: 'Goals', exact: true }).click()
  await expect(page.getByTestId('nt-results')).not.toContainText('Garden Robot')
})
test('reads a page in full and says what it could not read', async () => {
  const r = await call('nt.search', 'Home')
  expect(r.hits[0].item.id).toBe(ID.home)
  await go('overview')
  await page.getByTestId('nt-edited').getByRole('button', { name: 'Harbour Website', exact: true }).click()
  await expect(page.getByTestId('nt-text')).toContainText('sells tickets')
  await expect(page.getByTestId('nt-props')).toContainText('Launch two products')
  await expect(page.getByTestId('nt-links')).toContainText('Write ticket page')
  await shot('6-page')
  await page.getByTestId('nt-back').click()
  await page.getByTestId('nt-nav-ask').click()
  await page.getByTestId('nt-query').fill('Home')
  await page.getByTestId('nt-search').click()
  await page.getByTestId('nt-results').getByRole('button', { name: 'Home', exact: true }).click()
  await expect(page.getByTestId('nt-lost').first()).toContainText('not shared with JARVIS')
  await expect(page.getByTestId('nt-text')).toContainText('Gull')
  await shot('7-home')
})
test('shows databases, entries and connections', async () => {
  await go('databases')
  await page.getByTestId('nt-databases').getByRole('button', { name: 'Tasks', exact: true }).click()
  await expect(page.getByTestId('nt-entries')).toContainText('Pay old invoice')
  await page.getByLabel('Hide done').check()
  await expect(page.getByTestId('nt-entries')).not.toContainText('Pay old invoice')
  await shot('8-entries')
  await go('links')
  await expect(page.getByTestId('nt-stated')).toContainText('Linked in the “Project” column')
  await expect(page.getByTestId('nt-found')).toContainText('Robin Vale is on both')
  await shot('9-links')
})
test('notices edits and pages that are no longer shared', async () => {
  w.edit(ID.robot, [block.p('Now it also sweeps leaves.')], '2026-12-23T08:00:00.000Z')
  w.pages.find((p) => p.id === ID.greenhouse)!.shared = false
  const before = (await call('nt.overview')).lastFull
  await go('overview')
  await page.getByTestId('nt-sync').click()
  await expect.poll(async () => (await call('nt.overview')).lastFull, { timeout: 60_000 }).not.toBe(before)
  await expect(page.getByTestId('nt-events')).toContainText('Garden Robot')
  await expect(page.getByTestId('nt-events')).toContainText('Greenhouse idea')
})
test('runs real checks, stays read-only, and reaches the Knowledge Graph', async () => {
  await go('connection')
  await page.getByTestId('nt-diagnose').click()
  await expect(page.getByTestId('nt-diagnostics')).toContainText('Entries and their properties can be read.', { timeout: 20_000 })
  await expect(page.getByTestId('nt-diagnostics')).toContainText('JARVIS refuses every change')
  await shot('10-diagnostics')
  expect(w.log.some((l) => l.method === 'PATCH' || l.path === '/pages')).toBe(false)
  await call('kg.syncNow')
  expect(JSON.stringify(await call('kg.search', 'Harbour Website'))).toContain('Harbour Website')
})
test('disconnecting removes the token and the index', async () => {
  await page.getByTestId('nt-disconnect').click()
  await expect(page.getByTestId('nt-status')).toHaveText('Not connected')
  expect(await call('nt.overview')).toMatchObject({ connected: false, pages: 0 })
  expect(errors).toEqual([])
})
