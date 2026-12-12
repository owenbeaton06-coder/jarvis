// Self-Improvement Intelligence end to end, in a throwaway profile, through the real UI: reached from
// NEXUS, every Evolution Centre tab renders from real (initially empty) data, the orb reflects state,
// a measured proposal moves through approval and an experiment that honestly fails, emergency pause
// works, and the Human Development flows persist. No AI key is configured here, so nothing is generated.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-sii-e2e-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text()) && errors.push(m.text()))
  await page.setViewportSize({ width: 1520, height: 940 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
})

test('reached from NEXUS; every tab renders from real data; the orb opens its activity panel', async () => {
  await page.getByRole('navigation', { name: 'Operating mode' }).getByRole('button', { name: 'Nexus' }).click()
  await page.getByTestId('nexus').locator('[data-node="evolution"]').click()
  await page.getByTestId('nexus-panel').getByRole('button', { name: /Open Self-Improvement/ }).click()
  const centre = page.getByTestId('evolution-centre')
  await expect(centre).toBeVisible()
  await expect(page.getByTestId('evolution-orb')).toHaveAttribute('data-state', /monitoring|approval|error|analyzing/)
  await page.getByTestId('evolution-orb').click()
  await expect(page.getByTestId('evolution-activity')).toContainText('Current operation')
  await page.getByTestId('evolution-activity').getByRole('button', { name: 'Close' }).click()
  const nav = centre.getByRole('navigation', { name: 'Evolution Centre' })
  for (const t of ['Overview', 'Evolution', 'Diagnostics', 'Capabilities', 'Research', 'Experiments', 'Development', 'Human Development', 'Goals', 'Insights', 'History', 'Settings']) {
    await nav.getByRole('button', { name: t, exact: true }).click()
    await expect(nav.getByRole('button', { name: t, exact: true })).toHaveAttribute('aria-current', 'page')
    await page.waitForTimeout(150)
  }
  // Empty states, not invented numbers.
  await nav.getByRole('button', { name: 'Diagnostics', exact: true }).click()
  await expect(page.getByTestId('chart-llm.latency_p50')).toContainText(/No measurements|One measurement/)
  await nav.getByRole('button', { name: 'Research', exact: true }).click()
  await page.getByTestId('sii-research').click()
  await expect(page.getByText(/Technology discovery needs a Tavily key/)).toBeVisible()
})

test('measure → find a weakness → approve → isolated experiment → honest failure; governance and pause', async () => {
  const nav = page.getByTestId('evolution-centre').getByRole('navigation', { name: 'Evolution Centre' })
  await nav.getByRole('button', { name: 'Overview', exact: true }).click()
  await page.getByTestId('sii-monitor').click()
  await expect(page.getByText('Monitoring pass recorded.')).toBeVisible()
  await page.getByTestId('sii-analyze').click()
  await expect(page.getByText('Assessment and gap analysis finished.')).toBeVisible({ timeout: 30000 })
  // No AI provider in this profile: the Brain is measured as unavailable → a measured proposal.
  const props = (await call('sii.proposals')) as { id: string; title: string; origin: string; status: string }[]
  const restore = props.find((p) => p.title === 'Restore Brain')!
  expect(restore).toMatchObject({ origin: 'measured', status: 'proposed' })
  await nav.getByRole('button', { name: 'Capabilities', exact: true }).click()
  await page.getByRole('treeitem', { name: /Memory/ }).click()
  await expect(page.getByTestId('capability-detail')).toContainText('Assessment (explicit criteria)')
  await nav.getByRole('button', { name: 'Development', exact: true }).click()
  await page.getByTestId(`proposal-${restore.id}`).click()
  await expect(page.getByTestId('proposal-detail')).toContainText('Supporting evidence')
  await page.getByTestId('submit-proposal').click()
  const ask = page.getByTestId('sii-approvals').locator('[data-testid^="approval-"]').first()
  await expect(ask).toContainText(restore.id)
  await expect(page.getByTestId('evolution-orb')).toHaveAttribute('data-state', 'approval')
  await ask.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByTestId('proposal-detail')).toContainText('Approved')
  await page.getByTestId('start-experiment').click()
  // The background job re-measures: still no provider → the experiment fails, recorded with its criteria.
  await expect.poll(async () => ((await call('sii.proposals')) as { id: string; status: string }[]).find((p) => p.id === restore.id)!.status, { timeout: 60000 }).toBe('failed')
  await nav.getByRole('button', { name: 'Experiments', exact: true }).click()
  await expect(page.locator('[data-testid^="experiment-"]').first()).toContainText('not met')
  // Governance cannot be bypassed from the window either: deploying without readiness is refused.
  await expect(call('sii.deploy', restore.id)).rejects.toThrow(/not ready for deployment/)
  await nav.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByTestId('sii-pause').click()
  await expect(page.getByTestId('evolution-orb')).toHaveAttribute('data-state', 'paused')
  await expect(call('sii.startExperiment', restore.id)).rejects.toThrow(/Emergency pause/)
  await page.getByTestId('sii-resume').click()
  await expect(page.getByTestId('evolution-orb')).not.toHaveAttribute('data-state', 'paused')
  await nav.getByRole('button', { name: 'History', exact: true }).click()
  await expect(page.getByText(new RegExp(`${restore.id} identified`))).toBeVisible()
  await page.getByLabel('Governance audit log').check()
  await expect(page.getByText('governance-change').first()).toBeVisible()
})

test('Human Development: profile, skill with evidence-based assessment, plan → Performance goal, goals, insights', async () => {
  const nav = page.getByTestId('evolution-centre').getByRole('navigation', { name: 'Evolution Centre' })
  await nav.getByRole('button', { name: 'Human Development', exact: true }).click()
  await page.getByTestId('edit-profile').click()
  await page.getByLabel('Objectives (one per line)').fill('Become a stronger backend engineer')
  await page.getByLabel('Hours per week').fill('6')
  await page.getByTestId('save-profile').click()
  await expect(page.getByText('Become a stronger backend engineer')).toBeVisible()
  await page.getByLabel('Skill name').fill('SQL query optimisation')
  await page.getByLabel('Skill domain').selectOption({ label: 'Programming and technical skills' })
  await page.getByTestId('add-skill').getByRole('button', { name: 'Add skill' }).click()
  const detail = page.getByTestId('skill-detail')
  await expect(detail).toContainText('SQL query optimisation')
  await detail.getByLabel('Assessment kind').selectOption('demonstrated')
  await detail.getByLabel('Level').selectOption({ label: 'Competent' })
  await page.getByTestId('record-assessment').click()
  await expect(page.getByText(/A demonstrated level needs evidence: describe/)).toBeVisible()
  await detail.getByLabel('Evidence').fill('Rewrote the slow monthly report query: 9.2 s → 0.4 s with a composite index (EXPLAIN attached).')
  await page.getByTestId('record-assessment').click()
  await expect(detail).toContainText('Rewrote the slow monthly report query')
  await page.getByLabel('Plan objective').fill('Master query planning')
  await page.getByLabel('Plan steps').fill('Read the SQLite query planner docs\nOptimise three real queries\nAssess with an EXPLAIN review')
  await page.getByTestId('create-plan').click()
  await expect(page.locator('[data-testid^="plan-"]').first()).toContainText('Master query planning')
  await page.getByLabel('Step Read the SQLite query planner docs').check()
  await expect(page.locator('[data-testid^="plan-"]').first()).toContainText('1/3 steps')
  await nav.getByRole('button', { name: 'Goals', exact: true }).click()
  await expect(page.getByTestId('goals-tab')).toContainText('Master query planning') // the plan's Performance goal
  await page.getByLabel('Goal name').fill('Finish the database course')
  await page.getByTestId('create-goal').click()
  await expect(page.getByTestId('goal-detail')).toContainText('Finish the database course')
  await page.getByLabel('New milestone').fill('Module 1')
  await page.getByTestId('goal-detail').getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByTestId('goal-detail')).toContainText('Module 1')
  const perf = (await call('performance.views')) as { name: string }[]
  expect(perf.map((g) => g.name)).toEqual(expect.arrayContaining(['Master query planning', 'Finish the database course']))
  await nav.getByRole('button', { name: 'Insights', exact: true }).click()
  await page.getByTestId('generate-insights').click()
  await expect(page.getByText('Insights updated from your recorded data.')).toBeVisible()
  await page.screenshot({ path: 'test-results/sii-insights.png' })
  expect(errors).toEqual([])
})
