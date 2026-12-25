// The Intelligence Centre in the real app, in a throwaway profile. A local server plays the AI provider; everything
// else is real: planning, the agents' job engine, approvals, research, decisions, the bus and the reports.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/* eslint-disable @typescript-eslint/no-explicit-any */
let app: ElectronApplication, page: Page, server: Server, n = 0
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-ic-e2e-'))
const shots = process.env.IC_SHOTS
const call = <T = any>(m: string, ...a: unknown[]) => page.evaluate(([x, y]) => (window as any).jarvis.call(x, ...(y as unknown[])), [m, a] as const) as Promise<T>
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${name}.png`) }) } }
const tab = (t: string) => page.getByTestId(`ic-tab-${t}`).click()

const OBJECTIVE = { name: 'Used gear shop', description: 'Find out whether a small shop for used sports gear can work.', category: 'Business', days: 45, milestones: [{ key: 'm1', name: 'Check the market', description: 'Know who sells used gear nearby.', days: 10, needs: [], agent: 'market-opportunity', tasks: ['List competitors'] }, { key: 'm2', name: 'Work out the numbers', description: 'Know what it costs.', days: 20, needs: [], agent: 'data-analysis', tasks: [] }, { key: 'm3', name: 'Decide', description: 'Go ahead or stop.', days: 45, needs: ['m1', 'm2'], agent: null, tasks: ['Compare the options'] }], doneWhen: ['You decided, with reasons'], risks: ['Too few sellers'] }
const PLAN = { summary: 'One analysis.', tasks: [{ key: 't1', title: 'Describe the market', objective: 'Describe it', deliverable: 'A description', kind: 'analysis', department: 'business', agent: 'market-opportunity', dependsOn: [] }], specialists: [] }
const OPTIONS = { criteria: [{ name: 'Benefit', weight: 5 }, { name: 'Low cost', weight: 3 }], options: [{ name: 'Start online', summary: 'Sell on a marketplace first.', pros: ['Cheap to try'], cons: ['Fees'], risks: [{ text: 'Slow sales', likelihood: 3, impact: 2, answer: 'Set a test period' }], scores: { Benefit: { low: 5, likely: 7, high: 9 }, 'Low cost': { low: 7, likely: 9, high: 10 } }, steps: ['Choose a marketplace', 'List ten items'], hours: 20, cost: 100, reversible: true }, { name: 'Rent a shop', summary: 'Open a small shop.', pros: ['People can try gear'], cons: ['Rent'], risks: [{ text: 'Rent must be paid with few customers', likelihood: 4, impact: 5, answer: '' }], scores: { Benefit: { low: 3, likely: 8, high: 10 }, 'Low cost': { low: 0, likely: 2, high: 4 } }, steps: ['Find a place'], hours: 200, cost: 15000, reversible: false }] }
const REPORT = 'Many used skates are sold online because children outgrow them within one season.\n\nLocal clubs often hold gear swaps in the autumn before the first games.\n\n## Confidence\nThis is a made-up report for a test.'

function reply(res: ServerResponse, stream: boolean, o: { text?: string; tool?: { name: string; args: unknown } }) {
  const calls = o.tool ? [{ index: 0, id: `call_${++n}`, type: 'function', function: { name: o.tool.name, arguments: JSON.stringify(o.tool.args) } }] : undefined
  const usage = { prompt_tokens: 400, completion_tokens: 120, total_tokens: 520 }, base = { id: `c${++n}`, created: 1, model: 'mock-large' }, message = { role: 'assistant', content: o.text ?? '', ...(calls ? { tool_calls: calls } : {}) }, finish = calls ? 'tool_calls' : 'stop'
  if (!stream) { res.setHeader('content-type', 'application/json'); return void res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: finish }], usage })) }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`)
  res.end(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: finish }], usage })}\n\ndata: [DONE]\n\n`)
}
function model(b: any, res: ServerResponse) {
  const s = String(b.messages[0]?.content ?? ''), u = String(b.messages.find((m: any) => m.role === 'user')?.content ?? ''), say = (x: unknown) => reply(res, !!b.stream, { text: typeof x === 'string' ? x : JSON.stringify(x) })
  if (s.startsWith('You plan a long-term objective')) return say(OBJECTIVE)
  if (s.startsWith('You prepare a decision')) return say(OPTIONS)
  if (s.startsWith('You extract findings')) return say([{ quote: 'Many used skates are sold online because children outgrow them within one season', claim: 'Children outgrow skates within a season, so many are sold online.', hypothesis: null, stance: 'neutral' }, { quote: 'Nobody ever buys used gear in any town at all', claim: 'Not in the text.' }])
  if (s.startsWith('Write a conclusion')) return say('Used skates are easy to find online, because children outgrow them within a season.')
  if (s.startsWith('You are JARVIS, the central intelligence of an AI workforce')) return say(PLAN)
  if (s.includes('reviewing another agent')) return say('{"verdict":"accept","score":5,"issues":[]}')
  const key = /# Your task \(([^)]+)\)/.exec(u)?.[1]
  if (key) return void setTimeout(() => reply(res, !!b.stream, { tool: { name: 'workforce_submit', args: { result: 'The market has a few online sellers and one club swap a year. This is based on the mission text only.', summary: `${key} done`, evidence: [{ type: 'note', ref: 'mission objective' }], confidence: 0.7, reasoning: 'From the task.' } } }), 700)
  return say(REPORT)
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
  await call('ic.saveSettings', { restWhenBusy: false })
})
test.afterAll(async () => { await app?.close(); server?.close(); rmSync(dataDir, { recursive: true, force: true }) })

test('opens from the palette, empty and honest, and every section works without data or AI', async () => {
  await page.keyboard.press('Meta+k')
  await page.getByTestId('palette-input').fill('open intelligence centre')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('ic')).toBeVisible()
  await expect(page.getByTestId('ic-state')).toContainText(/Ready|Working|Needs you/)
  for (const t of ['workforce', 'tasks', 'objectives', 'strategy', 'improve', 'research', 'history', 'diagnostics', 'command']) {
    await tab(t)
    await expect(page.getByTestId(`ic-page-${t}`)).not.toContainText('Reading…')
  }
  await tab('workforce')
  await expect(page.getByTestId('ic-team').locator('tbody tr')).toHaveCount(10)
  await tab('strategy')
  await page.getByTestId('ic-question').fill('Which gear should I sell first?')
  await page.getByText('Or write the options yourself').click()
  await page.getByTestId('ic-own').fill('Skates\nSticks')
  await page.getByTestId('ic-own-go').click()
  await expect(page.getByTestId('ic-recommend')).toContainText('does not recommend')
  await page.getByLabel('Skates: Benefit').fill('9')
  await expect(page.getByTestId('ic-recommend')).toContainText('recommends “Skates”')
  await page.getByTestId('ic-save-scores').click()
  await expect(page.getByTestId('ic-decide')).toBeVisible()
})

test('an objective is planned, saved, given to the agents, and finished only by the user', async () => {
  await call('settings.update', { provider: 'custom', customBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, customModel: 'mock-large' })
  await tab('objectives')
  await page.getByTestId('ic-objective').fill('Find out if a shop for used sports gear could work')
  await page.getByTestId('ic-objective-plan').click()
  await expect(page.getByTestId('ic-plan-milestone')).toHaveCount(3)
  expect(await call<any[]>('ic.objectives')).toHaveLength(0)
  await shot('1-plan')
  await page.getByTestId('ic-plan-save').click()
  await expect(page.getByTestId('ic-objective-graph')).toBeVisible()
  await page.getByTestId('ic-start-milestone').first().click()
  await tab('tasks')
  await expect(page.getByTestId('ic-task-graph')).toContainText('Describe the market', { timeout: 20_000 })
  await shot('2-tasks')
  await tab('workforce')
  await expect(page.getByTestId('ic-others')).toContainText('Market Opportunity', { timeout: 3000 }).catch(() => undefined) // it may be finished already
  await shot('3-team-working')
  await tab('command')
  await expect(page.getByTestId('ic-needs')).toContainText('Is “Check the market” finished?', { timeout: 40_000 })
  await shot('4-command')
  await page.getByTestId('ic-pending').filter({ hasText: 'Check the market' }).getByTestId('ic-yes').click()
  await expect(page.getByTestId('ic-needs')).not.toContainText('Check the market')
  const o = (await call<any[]>('ic.objectives'))[0]
  expect(o.done).toBe(1)
  expect(o.progress).toBe(33)
  // Allowed to prepare: the next mission is made, and waits.
  await call('ic.helping', o.id, true)
  await expect.poll(async () => (await call('ic.overview')).pending.filter((p: any) => p.act === 'mission').length, { timeout: 20_000 }).toBe(1)
  await expect(page.getByTestId('ic-needs')).toContainText('Work out the numbers')
  await page.getByTestId('ic-pending').filter({ hasText: 'Work out the numbers' }).getByTestId('ic-no').click()
  await expect.poll(async () => (await call('ic.overview')).pending.filter((p: any) => p.act === 'mission').length).toBe(0)
  await tab('objectives')
  await page.getByRole('button', { name: 'Used gear shop' }).click()
  await expect(page.getByTestId('ic-objective-one')).toContainText('Mission completed')
  await shot('5-objective')
})

test('options are compared, the user decides, and the choice becomes an objective plan', async () => {
  await tab('strategy')
  await page.getByTestId('ic-question').fill('Start online or rent a shop?')
  await page.getByTestId('ic-think').click()
  await expect(page.getByTestId('ic-recommend')).toContainText('recommends “Start online”')
  await expect(page.getByTestId('ic-recommend')).toContainText('A clear lead')
  await shot('6-decision')
  await page.getByTestId('ic-decide').click()
  await page.getByTestId('ic-to-objective').click()
  await expect(page.getByTestId('ic-plan-milestone')).toHaveCount(2)
  await page.getByRole('button', { name: 'Cancel' }).click()
})

test('research shows exact passages, counts only what is accepted, and goes to the memory review', async () => {
  await tab('research')
  await page.getByTestId('ic-ask').fill('Is there demand for used sports gear?')
  await page.getByTestId('ic-ask-go').click()
  await page.getByRole('button', { name: 'Is there demand for used sports gear?' }).click()
  await expect(page.getByTestId('ic-finding')).toHaveCount(1, { timeout: 30_000 })
  await expect(page.getByTestId('ic-finding')).toContainText('no source')
  await page.getByTestId('ic-accept').click()
  await page.getByRole('button', { name: 'Draft from accepted findings' }).click()
  await expect(page.getByTestId('ic-conclusion')).toHaveValue(/easy to find online/)
  await page.getByTestId('ic-conclude').click()
  await page.getByTestId('ic-remember').click()
  await expect(page.getByTestId('ic-research-one')).toContainText('Sent to the memory review list.')
  await shot('7-research')
  await expect.poll(async () => (await call('ic.diagnostics')).bus.messages.filter((m: any) => m.topic === 'memory.suggest' && m.status === 'delivered').length).toBe(1)
})

test('improvement, history, reports and diagnostics show the real records', async () => {
  await tab('improve')
  await page.getByTestId('ic-look').click()
  await expect(page.getByTestId('ic-measured')).toContainText('100%')
  await shot('8-improve')
  await tab('history')
  await expect(page.getByTestId('ic-history')).toContainText('Research finished: Is there demand')
  await page.getByRole('button', { name: 'Daily and weekly reports' }).click()
  await page.getByTestId('ic-live-daily').click()
  await expect(page.getByTestId('ic-report')).toContainText('Check the market')
  await shot('9-report')
  await page.getByTestId('ic-make-daily').click()
  await expect.poll(async () => (await call<any[]>('ic.reports')).length).toBe(1)
  await tab('diagnostics')
  await expect(page.getByTestId('ic-bus').locator('tbody tr')).toHaveCount(6)
  await shot('10-diagnostics')
  await tab('command')
  await shot('11-command-after')
  await page.setViewportSize({ width: 1180, height: 820 })
  for (const t of ['command', 'workforce', 'objectives', 'improve']) { await tab(t); await page.waitForTimeout(150); expect(await page.getByTestId(`ic-page-${t}`).evaluate((e) => e.scrollWidth - e.clientWidth), t).toBeLessThanOrEqual(1) }
  await shot('12-narrow')
  expect(errors).toEqual([])
})
