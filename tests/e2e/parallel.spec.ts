// Parallel execution in the real app, in a throwaway profile. A local server plays the AI provider and answers slowly;
// the queue, the agents, the database, the governor and every button are real.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication, page: Page, server: Server, n = 0, active = 0, peak = 0, slow = 1500, failing = ''
const errors: string[] = [], submitted: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-par-e2e-')), shots = process.env.IC_SHOTS
const call = <T = any>(m: string, ...a: unknown[]) => page.evaluate(([x, y]) => (window as any).jarvis.call(x, ...(y as unknown[])), [m, a] as const) as Promise<T>
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const row = (title: string) => page.getByTestId('pl-task').filter({ has: page.getByRole('button', { name: title, exact: true }) })

function reply(res: ServerResponse, stream: boolean, text: string, tool?: { name: string; args: unknown }) {
  const calls = tool ? [{ index: 0, id: `call_${++n}`, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] : undefined
  const usage = { prompt_tokens: 400, completion_tokens: 120, total_tokens: 520 }, base = { id: `c${++n}`, created: 1, model: 'mock-large' }, message = { role: 'assistant', content: text, ...(calls ? { tool_calls: calls } : {}) }, finish = calls ? 'tool_calls' : 'stop'
  if (!stream) { res.setHeader('content-type', 'application/json'); return void res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: finish }], usage })) }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`)
  res.end(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: finish }], usage })}\n\ndata: [DONE]\n\n`)
}
function model(b: any, res: ServerResponse) {
  const s = String(b.messages[0]?.content ?? ''), u = String(b.messages.find((m: any) => m.role === 'user')?.content ?? '')
  if (s.includes('reviewing another agent')) return reply(res, !!b.stream, '{"verdict":"accept","score":5,"issues":[]}')
  const key = /# Your task \(([^)]+)\)/.exec(u)?.[1]
  if (!key) return reply(res, !!b.stream, 'Noted.')
  active++; peak = Math.max(peak, active)
  setTimeout(() => {
    active--
    if (failing === key) { res.statusCode = 400; return void res.end(JSON.stringify({ error: { message: 'made-up failure' } })) }
    submitted.push(key)
    const result = key === 'synthesis' ? 'All objectives were described. The two prices disagree, 40 or 90 dollars, and that stays open.' : key === 'o1' ? 'The average price of used skates is 40 dollars in this town.' : key === 'o2' ? 'The average price of used skates is 90 dollars in this town.' : `The work for ${key} is described here in full for the test.`
    reply(res, !!b.stream, '', { name: 'workforce_submit', args: { result, summary: `${key} done`, evidence: [{ type: 'note', ref: 'mission text' }], confidence: 0.7 } })
  }, slow)
}

test.describe.configure({ mode: 'serial' })
test.setTimeout(90_000)
test.beforeAll(async () => {
  server = createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)).on('end', () => (req.url?.endsWith('/chat/completions') ? model(JSON.parse(b), res) : res.end(JSON.stringify({ data: [{ id: 'mock-large' }] })))) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1' } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
  await call('settings.update', { provider: 'custom', customBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, customModel: 'mock-large' })
  await call('ic.saveSettings', { restWhenBusy: false })
  // The test measures the engine, so it must not depend on how busy this Mac is right now.
  await call('wf.updateSettings', { adaptive: false, peerReview: 'off' })
  await page.keyboard.press('Meta+k')
  await page.getByTestId('palette-input').fill('open intelligence centre')
  await page.keyboard.press('Enter')
  await page.getByTestId('ic-tab-tasks').click()
})
test.afterAll(async () => { await app?.close(); server?.close(); rmSync(dataDir, { recursive: true, force: true }) })

test('six objectives in one request: five run at the same time, the sixth waits, one report', async () => {
  await page.getByTestId('ic-mission').fill('1. Price in the shops\n2. Price at home\n3. Third subject\n4. Fourth subject\n5. Fifth subject\n6. Put it together (after 1, 2)')
  await expect(page.getByTestId('pl-items').locator('li')).toHaveCount(6)
  await expect(page.getByLabel('6 waits for')).toHaveValue('1, 2')
  for (const i of [1, 2, 3, 4, 5, 6]) await page.getByLabel(`Agent for ${i}`, { exact: true }).selectOption('strategic-planning')
  await page.getByLabel('Priority of 3', { exact: true }).selectOption('1')
  await shot('parallel-1-composer')
  await page.getByTestId('ic-mission-go').click()
  await expect.poll(() => active, { timeout: 15_000 }).toBe(5)
  await expect(page.locator('[data-testid=pl-task][data-status=running]')).toHaveCount(5)
  await expect(row('Put it together')).toContainText('Waits for')
  await expect(page.getByTestId('pl-resources')).toContainText('5 of 5')
  await shot('parallel-2-running')
  await expect(page.getByTestId('pl-report')).toContainText('stays open', { timeout: 30_000 })
  expect(peak).toBe(5)
  expect(submitted.indexOf('o6')).toBeGreaterThan(Math.max(submitted.indexOf('o1'), submitted.indexOf('o2')))
  expect([...submitted].sort()).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'synthesis'])
  await expect(page.getByTestId('pl-measured')).toContainText('Up to 5 at the same time')
  await expect(page.getByTestId('pl-conflicts')).toContainText('90 dollars')
  await page.getByTestId('pl-part').filter({ hasText: 'Price at home' }).click()
  await expect(page.getByTestId('pl-result')).toContainText('90 dollars')
  await expect(page.getByTestId('pl-log')).toContainText('1 AI request')
  await shot('parallel-3-report')
})

test('pause, continue, cancel, priority, another agent and try again act on the real engine', async () => {
  slow = 4000; failing = 'o3'; submitted.length = 0
  await page.getByTestId('ic-mission').fill('Alpha subject\nBeta subject\nGamma subject')
  for (const i of [1, 2, 3]) await page.getByLabel(`Agent for ${i}`, { exact: true }).selectOption('strategic-planning')
  await page.getByTestId('ic-mission-go').click()
  await expect.poll(() => active, { timeout: 15_000 }).toBe(3)
  await row('Alpha subject').getByTestId('pl-pause').click()
  await expect(row('Alpha subject')).toHaveAttribute('data-status', 'paused')
  await row('Beta subject').getByTestId('pl-cancel').click()
  await expect(row('Beta subject')).toHaveAttribute('data-status', 'cancelled')
  slow = 200
  await row('Alpha subject').getByLabel('Priority of Alpha subject').selectOption('1')
  await row('Alpha subject').getByLabel('Agent for Alpha subject').selectOption('data-analysis')
  await expect(row('Alpha subject')).toContainText('Data')
  await row('Alpha subject').getByTestId('pl-resume').click()
  await expect(row('Alpha subject')).toHaveAttribute('data-status', 'completed', { timeout: 20_000 })
  const v = await call('wf.parallel'), alpha = v.tasks.find((t: any) => t.title === 'Alpha subject')
  expect(alpha).toMatchObject({ priority: 1, agentId: 'data-analysis' })
  expect(v.tasks.find((t: any) => t.title === 'Beta subject').startedAt).toBeTruthy()
  expect(submitted).not.toContain('o2')
  const log = await call('wf.taskLog', alpha.id)
  expect(log.runs.map((r: any) => r.outcome).reverse()).toEqual(['paused', 'completed'])
  await call('wf.missionControl', alpha.missionId, 'cancel')
  await expect(row('Gamma subject')).toHaveAttribute('data-status', 'cancelled')
  await shot('parallel-4-controls')
})

test('a table is attached, a circle is refused, and the page has no errors', async () => {
  slow = 200; failing = ''
  await page.getByTestId('ic-mission').fill('Add up the goals')
  await page.getByTestId('pl-items').locator('input[type=file]').setInputFiles({ name: 'goals.csv', mimeType: 'text/csv', buffer: Buffer.from('name,goals\na,10\nb,20') })
  await expect(page.getByTestId('pl-items')).toContainText('goals.csv')
  await page.getByTestId('ic-mission').fill('First one (after 2)\nSecond one (after 1)')
  await expect(page.getByRole('alert')).toContainText('circle')
  await expect(page.getByTestId('ic-mission-go')).toBeDisabled()
  await page.getByTestId('ic-mission').fill('')
  await page.setViewportSize({ width: 900, height: 800 })
  await shot('parallel-5-narrow')
  expect(errors).toEqual([])
})
