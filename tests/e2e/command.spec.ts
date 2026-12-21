// Personal Command Centre through the real UI, in a throwaway profile: real tasks and projects ranked
// with reasons, every action (complete, add, postpone with confirmation, change level, dismiss,
// snooze), what-changed between visits, honest unavailable sources, and the narrow layout.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString()

test.beforeAll(async () => {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-cc-e2e-')), JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  const p = (await call('projects.add', { name: 'Mars habitat', status: 'active', dueAt: day(3) })) as { id: number }
  await call('tasks.add', { title: 'Order radiation sensors', priority: 'high', dueAt: day(-2), projectId: p.id })
  await call('tasks.add', { title: 'Draft life-support notes', priority: 'medium', dueAt: day(1), projectId: p.id })
  await call('tasks.add', { title: 'Tidy bookmarks', priority: 'low' })
})
const open = async () => {
  if (!(await page.getByTestId('command-centre').isVisible().catch(() => false))) (await page.getByTestId('system-status').click(), await page.getByTestId('open-command').click())
  await expect(page.getByTestId('command-centre').getByTestId('cc-summary')).toBeVisible()
}
test.afterAll(async () => {
  await app?.close()
})

test('opens from the top bar and shows the real day: priorities with reasons, projects, honest sources', async () => {
  (await page.getByTestId('system-status').click(), await page.getByTestId('open-command').click())
  const cc = page.getByTestId('command-centre')
  await expect(cc.getByTestId('cc-summary')).toContainText('1 overdue')
  await expect(cc.getByText(/Good (morning|afternoon|evening)\./)).toBeVisible()
  const critical = cc.getByTestId('cc-level-critical')
  await expect(critical).toContainText('Order radiation sensors')
  await expect(critical.getByTestId('cc-why').first()).toContainText('Overdue by 2 days')
  await expect(cc.getByTestId('cc-level-normal')).toContainText('Tidy bookmarks')
  await expect(cc.getByTestId('cc-project')).toContainText('Mars habitat')
  await expect(cc.getByTestId('cc-recommendations').getByTestId('cc-rec').first()).toContainText('Order radiation sensors')
  // Sources this test profile doesn't have are explained, not faked.
  await expect(cc.getByTestId('cc-comms')).toContainText(/Gmail|not connected|Mac app/i)
  await page.screenshot({ path: 'test-results/command-centre.png' })
})

test('quick action adds a real task; change level, postpone (asks first), complete', async () => {
  await open()
  const cc = page.getByTestId('command-centre')
  await cc.getByRole('button', { name: 'Create task' }).click()
  const form = cc.getByTestId('cc-quick-form')
  await form.getByLabel('What needs doing?').fill('Book launch venue')
  await form.getByLabel('Priority').selectOption('high')
  await form.getByRole('button', { name: 'Add' }).click()
  await expect(cc.getByTestId('cc-task').filter({ hasText: 'Book launch venue' })).toBeVisible()
  expect(((await call('tasks.list', 'open')) as { title: string; priority: string }[]).find((t) => t.title === 'Book launch venue')?.priority).toBe('high')

  const row = cc.getByTestId('cc-task').filter({ hasText: 'Tidy bookmarks' })
  await row.getByRole('button', { name: /^Tidy bookmarks/ }).click()
  await row.getByLabel('Change priority').selectOption('critical')
  await expect(cc.getByTestId('cc-level-critical')).toContainText('Tidy bookmarks')
  await expect(cc.getByTestId('cc-level-critical').getByTestId('cc-why').filter({ hasText: 'You set this to CRITICAL' })).toBeVisible()

  // Postpone asks for confirmation; declining changes nothing.
  const tidy = cc.getByTestId('cc-task').filter({ hasText: 'Tidy bookmarks' })
  if (!(await tidy.getByRole('button', { name: 'Postpone a day' }).isVisible())) await tidy.getByRole('button', { name: /^Tidy bookmarks/ }).click()
  page.once('dialog', (d) => void d.dismiss())
  await tidy.getByRole('button', { name: 'Postpone a day' }).click()
  const t0 = ((await call('tasks.list', 'open')) as { title: string; dueAt: string | null }[]).find((t) => t.title === 'Tidy bookmarks')!
  expect(t0.dueAt).toBeNull()
  page.once('dialog', (d) => void d.accept())
  await tidy.getByRole('button', { name: 'Postpone a day' }).click()
  await expect.poll(async () => ((await call('tasks.list', 'open')) as { title: string; dueAt: string | null }[]).find((t) => t.title === 'Tidy bookmarks')?.dueAt).not.toBeNull()

  await cc.getByRole('button', { name: 'Complete Draft life-support notes' }).click()
  await expect(cc.getByTestId('cc-task').filter({ hasText: 'Draft life-support notes' })).toHaveCount(0)
  await expect(cc.getByTestId('cc-activity')).toContainText('Completed “Draft life-support notes”')
  await expect(cc.getByTestId('cc-activity')).toContainText('Moved “Tidy bookmarks”')
})

test('recommendations: details, remind later and dismiss', async () => {
  await open()
  const cc = page.getByTestId('command-centre')
  const recs = cc.getByTestId('cc-recommendations')
  await expect(recs).toContainText('Suggestions — nothing here has been done yet')
  const first = recs.getByTestId('cc-rec').first()
  const title = (await first.locator('p').first().textContent())!
  await first.getByRole('button', { name: 'Remind me later' }).click()
  await expect(recs.getByText(title, { exact: true })).toHaveCount(0)
  const next = recs.getByTestId('cc-rec').first()
  if (await next.isVisible()) {
    const t2 = (await next.locator('p').first().textContent())!
    await next.getByRole('button', { name: 'Dismiss' }).click()
    await expect(recs.getByText(t2, { exact: true })).toHaveCount(0)
  }
})

test('what changed: after a visit, only new significant changes appear', async () => {
  await open()
  await call('command.seen')
  await call('tasks.add', { title: 'Server outage follow-up', priority: 'critical', dueAt: day(0) })
  const o = (await call('command.overview')) as { changes: { what: string; why: string }[] }
  expect(o.changes.map((c) => c.what)).toEqual(['New task: “Server outage follow-up”'])
  await expect(page.getByTestId('cc-changes')).toContainText('Server outage follow-up')
})

test('fits a narrow window in one column without sideways scrolling', async () => {
  await open()
  await page.setViewportSize({ width: 900, height: 900 })
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => { const el = document.querySelector('.command-centre')!; return el.scrollWidth <= el.clientWidth + 1 })).toBe(true)
  await page.screenshot({ path: 'test-results/command-centre-narrow.png' })
  await page.setViewportSize({ width: 1600, height: 1000 })
  expect(errors).toEqual([])
})
