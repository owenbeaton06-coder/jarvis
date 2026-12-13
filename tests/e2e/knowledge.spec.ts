// Knowledge Graph 2.0 through the real UI, in a throwaway profile: real records (a project with a task, a
// goal with no plan, memories that conflict, a conversation) are built into the graph by the real
// maintenance pass, then explored — 3D/2D, Explorer search, node panel + Source Inspector, Relations,
// Discoveries (dismiss), Timeline and Ask.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-kg-e2e-'))
const errors: string[] = []

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1470, height: 920 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  const now = new Date().toISOString()
  execFileSync('sqlite3', [
    join(dataDir, 'jarvis.db'),
    `INSERT INTO projects (name, description, status, created_at, updated_at) VALUES ('TaxPilot', 'Tax filing assistant app', 'active', '${now}', '${now}');
     INSERT INTO tasks (title, priority, created_at, project_id) VALUES ('Build TaxPilot onboarding', 'high', '${now}', 1);
     INSERT INTO conversations (title, created_at, updated_at) VALUES ('Planning TaxPilot', '${now}', '${now}');
     INSERT INTO episodes (conversation_id, title, summary, started_at, updated_at) VALUES (1, 'TaxPilot planning', 'User planned the TaxPilot launch with Stripe payments.', '${now}', '${now}');
     INSERT INTO memories (content, category, source, conversation_id, project_id, created_at, updated_at) VALUES ('User decided TaxPilot will use Stripe for payments', 'decision', 'extracted', 1, 1, '${now}', '${now}');
     INSERT INTO memories (content, category, source, created_at, updated_at) VALUES ('User prefers morning workouts', 'preference', 'user', '${now}', '${now}');
     INSERT INTO memories (content, category, source, created_at, updated_at, conflict_with) VALUES ('User prefers evening workouts', 'preference', 'user', '${now}', '${now}', 2);
     INSERT INTO goals (kind, name, created_at, updated_at) VALUES ('long', 'Reach 1500 elo in chess', '${now}', '${now}');`
  ])
  // Science candidates (the real table): shown as one cluster until opened.
  const cols = execFileSync('sqlite3', [join(dataDir, 'jarvis.db'), "SELECT group_concat(name || ':' || \"notnull\" || ':' || ifnull(dflt_value,'')) FROM pragma_table_info('sci_candidates')"]).toString()
  execFileSync('sqlite3', [
    join(dataDir, 'jarvis.db'),
    Array.from({ length: 12 }, (_, i) => sciInsert(cols, i, now)).join('\n')
  ])
})
/** One sci_candidates row filling every required column (the schema is read, not assumed). */
function sciInsert(cols: string, i: number, now: string): string {
  const known: Record<string, string> = { code: `'E2E-${i}'`, tic: String(1000 + i), status: "'candidate'", period: String(1.5 + i), created_at: `'${now}'`, updated_at: `'${now}'` }
  const names: string[] = []
  const vals: string[] = []
  for (const c of cols.trim().split(',')) {
    const [name, notnull, dflt] = c.split(':')
    if (name === 'id') continue
    if (known[name]) (names.push(name), vals.push(known[name]))
    else if (notnull === '1' && !dflt) (names.push(name), vals.push(/_at$|date/.test(name) ? `'${now}'` : '0'))
  }
  return `INSERT INTO sci_candidates (${names.join(', ')}) VALUES (${vals.join(', ')});`
}
test.afterAll(async () => {
  await app?.close()
})

test('Knowledge Universe: build, explore, inspect, discoveries, timeline, ask, 2D', async () => {
  await page.getByRole('button', { name: 'More sections' }).click()
  await page.getByRole('menuitem', { name: 'Memory' }).click()
  await page.getByRole('button', { name: 'Knowledge Universe', exact: true }).click()
  const ku = page.getByTestId('knowledge-universe')
  await expect(ku).toBeVisible()
  await ku.getByRole('button', { name: /Update/ }).click()
  await expect(page.getByTestId('kg-count')).toContainText(/Showing \d+ of \d+/, { timeout: 30000 })
  await expect(page.getByTestId('kg-status')).toContainText(/\d+ nodes · \d+ relationships/)
  await expect(page.getByTestId('kg-status')).toContainText(/Retrieval@5: \d+%/)
  await page.screenshot({ path: 'test-results/knowledge-3d.png' })

  // Explorer search → node panel with the Source Inspector.
  await ku.getByLabel('Search knowledge').fill('TaxPilot')
  await ku.getByLabel('Search knowledge').press('Enter')
  await ku.locator('[data-testid^="kg-item-"]', { hasText: /^TaxPilot/ }).first().click()
  await expect(page.getByTestId('kg-node-name')).toHaveText('TaxPilot')
  await expect(page.getByTestId('kg-source')).toContainText('From: Project')
  await expect(page.getByTestId('kg-node')).toContainText('Confirmed by you')
  await expect(page.getByTestId('kg-history')).toContainText('create')

  // Relations: the task is part of the project, with evidence.
  await ku.getByRole('tab', { name: 'Relations' }).click()
  await expect(page.getByTestId('kg-relations')).toContainText('Build TaxPilot onboarding')
  await expect(page.getByTestId('kg-relations')).toContainText('From your records')

  // Discoveries: the goal without a plan and the contradiction; dismiss one.
  await ku.getByRole('tab', { name: /Discoveries/ }).click()
  const disc = page.getByTestId('kg-discoveries')
  await expect(disc).toContainText('No plan yet for the goal “Reach 1500 elo in chess”')
  await expect(disc).toContainText(/Conflicting/)
  const gap = disc.locator('[data-testid^="kg-discovery-"]', { hasText: 'No plan yet' })
  await gap.getByRole('button', { name: 'Dismiss' }).click()
  await expect(gap).toHaveCount(0)
  await page.screenshot({ path: 'test-results/knowledge-discoveries.png' })

  // Timeline and Ask.
  await ku.getByRole('tab', { name: 'Timeline' }).click()
  await expect(page.getByTestId('kg-timeline')).toContainText('added')
  await ku.getByRole('tab', { name: 'Ask' }).click()
  await ku.getByLabel('Ask the knowledge graph').fill('What payments will TaxPilot use?')
  await ku.getByLabel('Ask the knowledge graph').press('Enter')
  await expect(page.getByTestId('kg-ask')).toContainText('TaxPilot')

  // Science candidates start as one cluster (selecting it in the graph, or this toggle, opens it).
  await expect(page.getByTestId('kg-count')).toContainText('12 science candidates grouped')
  await ku.getByLabel('Group science candidates').uncheck()
  await expect(page.getByTestId('kg-count')).not.toContainText('grouped')
  await ku.getByLabel('Group science candidates').check()
  await expect(page.getByTestId('kg-count')).toContainText('12 science candidates grouped')

  // The memory branch reports the graph's health from the real service.
  const mem = (await page.evaluate(() => (window as any).jarvis.call('branches.detail', 'memory'))) as { connectionList: { name: string; detail: string }[]; facts: { label: string; value: string }[] }
  expect(mem.connectionList.find((c) => c.name === 'Knowledge Graph 2.0')?.detail).toMatch(/\d+ items · \d+ links · updated/)
  expect(mem.facts.find((f) => f.label.startsWith('Graph retrieval@5'))?.value).toMatch(/%|not measured yet/)

  // 2D view.
  await ku.getByRole('button', { name: '2D' }).click()
  await expect(ku.getByRole('button', { name: '2D' })).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(1200)
  await page.screenshot({ path: 'test-results/knowledge-2d.png' })
  expect(errors).toEqual([])
})
