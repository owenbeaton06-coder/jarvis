// Anomaly Detection end to end on this Mac, in a throwaway profile. Real readings; the only things made
// up are a harmless program that just sleeps and a temporary folder whose files are deleted.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication
let page: Page
let decoy: ChildProcess | null = null
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-anom-e2e-'))
const work = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-anom-work-')))
const docs = join(work, 'docs')
const shots = process.env.ANOM_SHOTS
const call = <T = any>(method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) as Promise<T>
const shot = async (n: string) => { if (shots) await page.screenshot({ path: join(shots, `${n}.png`) }) }
const go = async (p: string) => { await page.getByTestId(`anom-nav-${p}`).click(); await expect(page.getByTestId(`anom-page-${p}`)).toBeVisible() }
const active = () => call<any[]>('anom.list', { status: 'active' })

test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

test.beforeAll(async () => {
  mkdirSync(docs)
  for (let i = 0; i < 60; i++) writeFileSync(join(docs, `letter ${i}.txt`), `letter ${i}`)
  writeFileSync(join(work, 'd.c'), '#include <unistd.h>\nint main(void){ sleep(600); return 0; }\n')
  execFileSync('xcrun', ['clang', '-O2', '-o', join(work, 'sleepy-helper'), join(work, 'd.c')])
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1', JARVIS_TEST_SYSINTEL: '1' } })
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
})
test.afterAll(async () => {
  decoy?.kill('SIGKILL')
  await app?.close()
  rmSync(work, { recursive: true, force: true })
  rmSync(dataDir, { recursive: true, force: true })
})

test('opens from All features and shows real coverage, with honest gaps', async () => {
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('anomaly')
  await page.locator('[data-testid^="feature-"][data-testid$="-anomaly"]').first().click()
  await expect(page.getByTestId('anomaly-centre')).toBeVisible()
  await expect(page.getByTestId('anom-health')).toContainText(/Not checked yet|Nothing unusual/)
  await call('anom.addFolder', docs)
  await page.getByTestId('anom-scan').click()
  await expect.poll(async () => (await call('anom.overview')).coverage.filter((c: any) => c.state === 'on').length, { timeout: 60_000 }).toBeGreaterThan(8)
  const o = await call('anom.overview')
  expect(o.coverage.filter((c: any) => c.state === 'error')).toEqual([])
  await expect(page.getByTestId('anom-coverage')).toContainText('No bank is connected.')
  await expect(page.getByTestId('anom-health')).toContainText('Learning what is normal')
  await expect(page.getByTestId('anom-health-parts')).toContainText('visible')
  // The first look learns what is already here instead of reporting it.
  expect((await active()).filter((a) => ['new-program', 'new-network-app', 'mass-delete'].includes(a.detector))).toEqual([])
  await shot('1-overview-first')
})

test('a new unsigned program and a mass deletion are found, explained and grouped', async () => {
  decoy = spawn(join(work, 'sleepy-helper'), [], { stdio: 'ignore' })
  for (let i = 0; i < 50; i++) rmSync(join(docs, `letter ${i}.txt`))
  await expect.poll(async () => { await call('anom.scan'); return (await active()).map((a) => a.detector) }, { timeout: 45_000, intervals: [2000] }).toEqual(expect.arrayContaining(['new-program', 'mass-delete']))
  const p = (await active()).find((a) => a.detector === 'new-program' && a.resource.includes('sleepy-helper'))
  expect(p).toBeTruthy()
  await page.getByTestId('anom-active').getByTestId('anom-row').filter({ hasText: 'sleepy-helper' }).first().click()
  await expect(page.getByTestId('anom-report')).toContainText('What is different from normal?')
  await expect(page.getByTestId('anom-timeline')).toContainText('sleepy-helper')
  await shot('2-case')
})

test('JARVIS investigates by itself, ranks causes, and puts a fix up for approval', async () => {
  const id = (await active()).find((a) => a.detector === 'new-program' && a.resource.includes('sleepy-helper')).incidentId
  await expect.poll(async () => (await call('anom.incident', id)).agent?.steps.length ?? 0, { timeout: 20_000 }).toBeGreaterThan(5)
  await expect(page.getByTestId('anom-causes')).toContainText('For:')
  await expect(page.getByTestId('anom-agent')).toContainText('Still watching')
  await page.getByTestId('anom-agent').locator('summary').click()
  await expect(page.getByTestId('anom-agent')).toContainText('Examined sleepy-helper')
  await shot('11-agent')
  await expect.poll(async () => (await call('anom.workflows')).approvals.length, { timeout: 15_000 }).toBeGreaterThan(0)
  expect(decoy!.exitCode ?? decoy!.signalCode).toBeNull()
  await go('live')
  await call('sysi.processes') // the first list waits while macOS checks each program's maker
  await page.getByPlaceholder('Search processes').fill('sleepy-helper')
  await page.getByTestId('anom-process-row').first().click()
  await expect(page.getByTestId('anom-process')).toContainText('not proof of anything harmful')
  await expect(page.getByTestId('anom-process')).toContainText('written since it opened')
  await shot('12-process')
  await go('workflows')
  await expect(page.getByTestId('anom-approvals')).toContainText('sleepy-helper')
  await expect(page.getByTestId('anom-workflow-runs')).toContainText('Unfamiliar program')
  await page.getByTestId('anom-workflow-name').fill('My workflow')
  await page.getByTestId('anom-workflow-add').click()
  await expect(page.getByTestId('anom-workflows')).toContainText('My workflow')
  await shot('13-workflows')
  await go('predict')
  await expect(page.getByTestId('anom-learning-progress')).toContainText('of 2 days')
  await shot('14-predictions')
  await go('timeline')
  await page.getByTestId('anom-timeline-search').fill('sleepy')
  await expect(page.getByTestId('anom-global-timeline')).toContainText('Unfamiliar program: sleepy-helper')
  await shot('15-timeline')
  await go('cases')
})

test('ending a program shows what will happen, and nothing happens until it is approved', async () => {
  const p = (await active()).find((a) => a.detector === 'new-program' && a.resource.includes('sleepy-helper'))
  await expect(call('anom.act', p.id, 'end', false)).rejects.toThrow(/approval/)
  await page.getByTestId('anom-act-end').first().click()
  await expect(page.getByTestId('anom-approve')).toContainText('Undo:')
  expect(decoy!.exitCode ?? decoy!.signalCode).toBeNull()
  await shot('3-approve')
  await page.getByTestId('anom-approve-yes').click()
  await expect.poll(() => decoy!.exitCode ?? decoy!.signalCode, { timeout: 15_000 }).not.toBeNull()
  expect(existsSync(join(work, 'sleepy-helper'))).toBe(true)
  const a = await call('anom.audit')
  expect(a.intact).toBe(true)
  expect(a.total).toBeGreaterThan(1)
})

test('decisions, own rules and every page work', async () => {
  await go('map')
  await page.getByTestId('anom-node-anomaly').first().click()
  await expect(page.getByText('Show everything')).toBeVisible()
  await shot('7-map')
  await go('cases')
  await page.getByTestId('anom-normal').click()
  await expect.poll(async () => (await call<any[]>('anom.learned')).length).toBeGreaterThan(0)
  await go('settings')
  await page.getByTestId('anom-rule-limit').fill('75')
  await page.getByTestId('anom-rule-save').click()
  await expect(page.getByTestId('anom-rules')).toContainText('above 75 %')
  await expect(page.getByTestId('anom-folders')).toContainText('docs')
  await expect(page.getByTestId('anom-blind')).toContainText('App privacy permissions')
  await expect(page.getByTestId('anom-fixes')).toContainText('Watching for a week')
  await shot('4-settings')
  await go('live')
  await expect(page.getByTestId('anom-apps').locator('tbody tr').first()).toBeVisible()
  await shot('5-live')
  await go('security')
  await expect(page.getByTestId('anom-area-network')).toBeVisible()
  await shot('6-security')
  await go('finance')
  await expect(page.getByTestId('anom-area-finance')).toContainText('No bank is connected.')
  await go('history')
  for (const k of ['weekly', 'optimization']) {
    await page.getByTestId(`anom-report-${k}`).click()
    await expect(page.getByTestId('anom-report-body')).toContainText(k === 'weekly' ? 'Weekly system report' : 'Speed and storage report', { timeout: 65_000 })
  }
  await expect(page.getByTestId('anom-report-body')).toContainText('Largest app folders')
  await expect(page.getByTestId('anom-history')).toContainText('sleepy-helper')
  await shot('8-history')
  await go('overview')
  await shot('9-overview')
  await page.setViewportSize({ width: 900, height: 800 })
  await shot('10-narrow')
  expect(await page.getByTestId('anomaly-centre').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
  expect(errors).toEqual([])
})
