// The ten-system architecture through the real UI, in a throwaway profile: the primary navigation is
// exactly the ten systems, each expands to its modules and opens a dedicated screen (overview, status,
// modules, recent activity), BRAIN plans a request across systems, TOOLS lists the one tool registry,
// modules open their existing workspaces, and the underlying branches are all still there.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-systems-e2e-'))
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
  await page.setViewportSize({ width: 1500, height: 940 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
})
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) // eslint-disable-line @typescript-eslint/no-explicit-any

test('ten systems: navigation, dedicated screens, BRAIN coordination, TOOLS registry, modules and preserved branches', async () => {
  test.setTimeout(120_000)
  const nav = page.getByTestId('system-nav')
  await expect(nav).toBeVisible()
  const names = ['Brain', 'Memory', 'Voice', 'Intelligence', 'Spatial', 'Automation', 'Self Improvement', 'Scientific', 'Tools', 'Agent']
  const ids = ['brain', 'memory', 'voice', 'intelligence', 'spatial', 'automation', 'evolution', 'science', 'integrations', 'workforce']
  for (let i = 0; i < 10; i++) await expect(page.getByTestId(`system-${ids[i]}`)).toContainText(names[i], { ignoreCase: true })
  await expect(nav.locator('[data-testid^="system-toggle-"]')).toHaveCount(10) // exactly ten primary systems

  // INTELLIGENCE expands to its modules (Sonic and TickR/finance among them).
  await page.getByTestId('system-toggle-intelligence').click()
  const intel = page.getByTestId('system-modules-intelligence')
  for (const m of ['Web Intelligence', 'Financial Intelligence', 'Hockey Intelligence', 'Sonic Intelligence', 'Video Creation Centre', 'Learning', 'Looksmaxxing Intelligence']) await expect(intel).toContainText(m)
  // The expanded state is remembered.
  expect(await page.evaluate(() => localStorage.getItem('systems.expanded'))).toContain('"intelligence":true')

  // Every system has a dedicated screen with overview, status, modules and recent activity.
  for (const id of ids) {
    await page.getByTestId(`system-${id}`).click()
    const hub = page.getByTestId(`hub-${id}`)
    await expect(hub).toBeVisible()
    await expect(hub.getByTestId('hub-overview')).toBeVisible()
    await expect(hub.getByTestId('hub-modules')).toBeVisible()
    await expect(hub.getByTestId('hub-status')).not.toContainText('Checking…', { timeout: 20_000 })
    await expect(hub.getByTestId('hub-activity')).toBeVisible()
  }

  // BRAIN: a coordination plan across systems for the documented example.
  await page.getByTestId('system-brain').click()
  await page.getByTestId('brain-plan-input').fill('Write a comprehensive hockey prospect report and keep monitoring them every week')
  await page.getByTestId('brain-plan-go').click()
  const plan = page.getByTestId('brain-plan')
  for (const s of ['BRAIN', 'AGENT', 'INTELLIGENCE', 'MEMORY', 'TOOLS', 'AUTOMATION', 'SELF IMPROVEMENT']) await expect(plan).toContainText(s)
  await expect(plan).toContainText('every week')

  // TOOLS: the single tool registry with risk tiers and permissions.
  await page.getByTestId('system-integrations').click()
  const reg = page.getByTestId('tool-registry')
  await expect(reg).toContainText('hockey_player')
  await expect(reg).toContainText('sonic_compose')
  await expect(reg).toContainText('always-confirm')

  // VOICE holds communications: iMessage and calling.
  await page.getByTestId('system-voice').click()
  await expect(page.getByTestId('module-voice-imessage')).toContainText('iMessage')
  await expect(page.getByTestId('module-voice-calling')).toContainText('Bland')

  // Modules open their existing workspaces.
  await page.getByTestId('system-intelligence').click()
  await page.getByTestId('module-intel-sonic').click()
  await expect(page.getByTestId('sonic-centre')).toBeVisible()
  await page.getByTitle('Back to the home screen (Esc)').first().click()
  await page.getByTestId('system-workforce').click()
  await page.getByTestId('module-agent-workforce').click()
  await expect(page.getByTestId('agent-workforce')).toBeVisible()
  await page.getByTitle('Back to the home screen (Esc)').first().click()
  await page.getByTestId('system-evolution').click()
  await page.getByTestId('module-improve-jarvis').click()
  await expect(page.getByTestId('evolution-centre')).toBeVisible()

  // Nothing underneath was removed: all twenty branches still report, grouped into the ten systems.
  const branches = (await call('branches.list')) as { id: string }[]
  expect(branches.length).toBe(20)
  const systems = (await call('systems.list')) as { id: string; modules: unknown[] }[]
  expect(systems.map((s) => s.id)).toEqual(ids)
  expect(systems.reduce((n, s) => n + s.modules.length, 0)).toBeGreaterThanOrEqual(30)
  expect(errors).toEqual([])
})
