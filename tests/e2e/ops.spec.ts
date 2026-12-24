// Operations in the real app, in a throwaway profile: palette, timeline, workflow builder, App Health, research.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication
let page: Page
let server: Server
const errors: string[] = [], asked: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-ops-e2e-'))
const shots = process.env.OPS_SHOTS
const call = <T = any>(m: string, ...a: unknown[]) => page.evaluate(([x, y]) => (window as any).jarvis.call(x, ...(y as unknown[])), [m, a] as const) as Promise<T>
const shot = async (n: string) => { if (shots) { await page.waitForTimeout(450); await page.screenshot({ path: join(shots, `${n}.png`) }) } }
const tab = async (t: string) => { await page.keyboard.press('Meta+j'); await page.getByTestId(`ops-tab-${t}`).click() }
const palette = async (text: string) => { await page.keyboard.press('Meta+k'); await expect(page.getByTestId('palette')).toBeVisible(); await page.getByTestId('palette-input').fill(text) }

test.describe.configure({ mode: 'serial' })
test.setTimeout(90_000)
test.beforeAll(async () => {
  server = createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)).on('end', () => {
      asked.push(`${req.url} ${b}`)
      res.setHeader('content-type', 'application/json')
      if (req.url!.startsWith('/crossref/')) return res.end(JSON.stringify({ message: { title: ['Sleep and recall'], author: [{ family: 'Roe', given: 'J' }], issued: { 'date-parts': [[2024]] }, 'container-title': ['Journal of Examples'], type: 'journal-article' } }))
      if (req.url === '/osv/v1/querybatch') return res.end(JSON.stringify({ results: JSON.parse(b).queries.map((q: any) => (q.package.name === 'zod' ? { vulns: [{ id: 'GHSA-test' }] } : {})) }))
      res.end(JSON.stringify({ id: 'GHSA-test', summary: 'Made-up flaw for this test', database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'zod' }, ranges: [{ events: [{ fixed: '99.0.0' }] }] }] }))
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_OPS_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => { await app?.close(); server.close(); rmSync(dataDir, { recursive: true, force: true }) })

test('the palette prepares a task, adds it only after a yes, and finds it', async () => {
  await palette('create task book the hall tomorrow')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette-confirm')).toContainText('book the hall')
  expect(await call<any[]>('tasks.list')).toHaveLength(0)
  await shot('1-palette-confirm')
  await page.getByTestId('palette-yes').click()
  await expect.poll(async () => (await call<any[]>('tasks.list')).length).toBe(1)
  await palette('hall')
  await expect(page.getByTestId('palette-item').filter({ hasText: 'book the hall' })).toBeVisible()
  await shot('2-palette-search')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('palette')).toBeHidden()
  await palette('open timeline')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('ops-timeline')).toBeVisible()
  await expect(page.getByTestId('ops-entry').filter({ hasText: 'book the hall' })).toBeVisible()
  await shot('3-timeline')
})
test('Operations shows real numbers for every part', async () => {
  await tab('ops')
  await expect(page.getByTestId('ops-page')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('ops-page')).not.toContainText('could not be read')
  await expect(page.getByTestId('ops-system').getByRole('meter').first()).toHaveAttribute('aria-valuenow', /\d+/)
  await expect(page.getByTestId('ops-agents')).toContainText('of')
  await shot('4-operations')
})
test('a workflow is drawn, tested without effect, run, asks, and is kept', async () => {
  await tab('flows')
  await page.getByTestId('flow-new').click()
  await page.getByTestId('flow-name').fill('Ask then add')
  await page.getByTestId('add-approval').click()
  await page.getByTestId('field-question').fill('Add the task?')
  await page.getByTestId('add-task').click()
  await page.getByTestId('field-title').fill('From the workflow')
  // Draw the "no" arrow by hand to a second step.
  await page.getByTestId('node-approval1').click()
  await page.getByTestId('add-notify').click()
  await page.getByTestId('field-title').fill('Not added')
  const box = (await page.getByTestId('node-notify1').boundingBox())!
  await page.mouse.move(box.x + 60, box.y + 20); await page.mouse.down(); await page.mouse.move(box.x + 60, box.y + 140, { steps: 5 }); await page.mouse.up()
  expect((await page.getByTestId('node-notify1').boundingBox())!.y).toBeGreaterThan(box.y + 80)
  await shot('5-builder')
  await page.getByTestId('flow-save').click()
  await expect.poll(async () => (await call<any[]>('ops.flows')).length).toBe(1)
  const f = (await call<any[]>('ops.flows'))[0]
  expect(f.graph.edges).toEqual(expect.arrayContaining([{ from: 'approval1', port: 'yes', to: 'task1' }, { from: 'approval1', port: 'no', to: 'notify1' }]))
  expect(f.enabled).toBe(false)
  await page.getByTestId('flow-try').click()
  await expect(page.getByTestId('flow-run-page')).toBeVisible()
  await expect(page.getByTestId('run-status')).toContainText('Finished')
  await expect(page.getByTestId('run-steps')).toContainText('would ask')
  expect(await call<any[]>('tasks.list')).toHaveLength(1)
  await call('ops.runFlow', f.id, false)
  await tab('flows')
  await expect(page.getByTestId('ops-questions')).toContainText('Add the task?')
  await shot('6-question')
  await page.getByTestId('ops-yes').click()
  await expect.poll(async () => (await call<any[]>('tasks.list')).length).toBe(2)
  await page.getByTestId('flow-runs').getByRole('button').first().click()
  await expect(page.getByTestId('run-status')).toContainText('Finished')
  await shot('7-run')
})
test('a ready-made workflow reacts to a real event', async () => {
  await tab('flows')
  await page.getByTestId('tpl-project-refresh').getByText('Add').or(page.getByTestId('tpl-project-refresh')).first().click()
  await expect(page.getByTestId('flow-builder')).toBeVisible()
  const f = (await call<any[]>('ops.flows')).find((x) => x.template === 'project-refresh' || x.name === 'Keep the overview fresh')
  await call('ops.enableFlow', f.id, true)
  const p = await call<any>('projects.add', { name: 'Apollo' })
  await page.waitForTimeout(1200)
  await call('projects.update', p.id, { description: 'Now with a plan' })
  await expect.poll(async () => (await call<any[]>('ops.runs', f.id)).filter((r) => r.status === 'done').length, { timeout: 20_000 }).toBeGreaterThan(0)
})
test('App Health checks itself, finds a package flaw, and maps its own code', async () => {
  await tab('health')
  await expect(page.getByTestId('check-db')).toContainText('Working', { timeout: 20_000 })
  await expect(page.getByTestId('check-methods')).toContainText('Working')
  await page.getByTestId('health-check-packages').click()
  await expect(page.getByTestId('health-packages')).toContainText('Made-up flaw for this test', { timeout: 20_000 })
  expect(asked.join('\n')).not.toMatch(/\/Users\/|book the hall|Apollo/)
  await expect(page.getByTestId('health-arch')).toContainText('main/ops')
  await shot('8-health')
  await page.getByTestId('health-arch').scrollIntoViewIfNeeded()
  await shot('9-architecture')
})
test('research: a source, a hypothesis and a finding become evidence', async () => {
  await palette('open research workspace')
  await page.keyboard.press('Enter')
  await page.getByTestId('res-title').fill('Sleep and recall')
  await page.getByTestId('res-create').click()
  await page.getByTestId('res-add-hyp').fill('More sleep improves recall')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('res-hyp')).toContainText('No evidence yet')
  await page.getByTestId('res-add-source').fill('10.1000/xyz123')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('res-source')).toContainText('Journal of Examples')
  await page.getByTestId('res-finding-text').fill('Eight hours helped')
  await page.getByTestId('res-finding-src').selectOption({ index: 1 })
  await page.getByTestId('res-finding-hyp').selectOption({ index: 1 })
  await page.getByTestId('res-add-finding').click()
  await expect(page.getByTestId('res-hyp')).toContainText('Evidence supports it')
  await shot('10-research')
  await page.getByTestId('open-context').click()
  await expect(page.getByTestId('context-panel')).toContainText('Sleep and recall')
  await shot('11-context')
  await page.keyboard.press('Escape')
  await palette('create a task from this')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette-confirm')).toContainText('Sleep and recall')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
})
test('it fits a small window, features stay one shortcut away, and nothing broke', async () => {
  await page.setViewportSize({ width: 1100, height: 720 })
  for (const t of ['ops', 'timeline', 'flows', 'health']) {
    await tab(t)
    await page.waitForTimeout(500)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), t).toBe(true)
    await shot(`12-small-${t}`)
  }
  await page.keyboard.press('Meta+Shift+k')
  await expect(page.getByPlaceholder('Search features')).toBeVisible()
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
  expect((await call<any>('ops.health')).checks.filter((c: any) => c.state === 'bad')).toEqual([])
})
