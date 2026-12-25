// Agent Workforce through the real UI, in a throwaway profile. A local OpenAI-compatible server stands in
// for the AI provider (JARVIS's own "custom provider" path) and answers like a model would: a plan, agent
// tool calls (sharing a finding, requesting an approval, submitting with evidence) and reviews. Everything
// else is real: the job engine, the task graph, verification, the approval queue (approving runs the real
// tasks_update tool on a real task), the UI sections and the controls.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
let server: Server
let port = 0
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-wf-e2e-'))
const errors: string[] = []
const seen = { calls: 0, plan: 0 }
let taskId = 0

const PLAN = {
  summary: 'Two analyses in parallel, then operations tidies the task list using both.',
  tasks: [
    { key: 't1', title: 'Size the opportunity', objective: 'Estimate the yearly saving', deliverable: 'An estimate with the arithmetic', kind: 'analysis', department: 'business', agent: 'business-development', dependsOn: [] },
    { key: 't2', title: 'Assess the market', objective: 'Assess demand', deliverable: 'An assessment', kind: 'analysis', department: 'business', agent: 'market-opportunity', dependsOn: [] },
    { key: 't3', title: 'Update the task list', objective: 'Rename the planning task to reflect the decision', deliverable: 'The renamed task', kind: 'operations', department: 'operations', agent: 'task-management', dependsOn: ['t1', 't2'] }
  ],
  specialists: []
}

/** One streamed chat completion (text or a single tool call), with usage in the final chunk. */
function reply(res: import('node:http').ServerResponse, o: { text?: string; tool?: { name: string; args: unknown } }) {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const base = { id: `c${seen.calls}`, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: 'mock-large' }
  const delta = o.tool ? { role: 'assistant', tool_calls: [{ index: 0, id: `call_${seen.calls}`, type: 'function', function: { name: o.tool.name, arguments: JSON.stringify(o.tool.args) } }] } : { role: 'assistant', content: o.text ?? '' }
  res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`)
  res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: o.tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 400, completion_tokens: 120, total_tokens: 520 } })}\n\n`)
  res.write('data: [DONE]\n\n')
  res.end()
}

function model(body: { messages: { role: string; content: string | null }[] }, res: import('node:http').ServerResponse) {
  seen.calls++
  const system = String(body.messages[0]?.content ?? '')
  const user = body.messages.find((m) => m.role === 'user')
  const prompt = String(user?.content ?? '')
  const turns = body.messages.filter((m) => m.role === 'assistant').length
  if (system.startsWith('You are JARVIS, the central intelligence of an AI workforce')) {
    seen.plan++
    return reply(res, { text: JSON.stringify(PLAN) })
  }
  if (system.includes('reviewing another agent')) return reply(res, { text: '{"verdict":"accept","score":5,"issues":[]}' })
  const key = /# Your task \(([^)]+)\)/.exec(prompt)?.[1] ?? '?'
  const submit = (result: string, evidence: unknown[]) => reply(res, { tool: { name: 'workforce_submit', args: { result, summary: `${key} done`, evidence, confidence: 0.8, reasoning: 'Worked from the task material.' } } })
  if (key === 't1') {
    if (turns === 0) return void setTimeout(() => reply(res, { tool: { name: 'workforce_share_finding', args: { subject: 'Saving estimate', body: 'About 84 per year at 7% of 1200.' } } }), 600)
    return submit('Estimated yearly saving: 84 (7% of 1200). This is an estimate from the stated figures.', [{ type: 'calculation', ref: '1200*0.07', value: 84 }])
  }
  if (key === 't2') {
    if (turns === 0) return void setTimeout(() => submit('Demand assessment: moderate, based on the mission description only (not verified against external data).', [{ type: 'note', ref: 'mission objective' }]), 600)
    return submit('Demand assessment: moderate.', [])
  }
  if (key === 't3') {
    if (turns === 0 && !prompt.includes('# Decisions on actions you requested')) return reply(res, { tool: { name: 'workforce_request_approval', args: { tool: 'tasks_update', input: { id: taskId, title: 'Planning (decided by the workforce)' }, action: `Rename task #${taskId}`, why: 'The analyses settled the decision', systems: 'JARVIS Tasks', reversible: 'Yes — rename it back' } } })
    return submit('Renamed the planning task after your approval.', [{ type: 'record', ref: `tasks:${taskId}` }])
  }
  if (key === 'synthesis') return submit('Final: the saving is about 84 per year (estimate); demand is moderate (unverified); the task list was updated with your approval.', [])
  return reply(res, { text: 'ok' })
}

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => {
      if (req.method === 'POST' && req.url?.endsWith('/chat/completions')) return model(JSON.parse(b), res)
      if (req.url?.endsWith('/models')) return void res.end(JSON.stringify({ data: [{ id: 'mock-large' }] }))
      res.writeHead(404).end()
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  port = (server.address() as { port: number }).port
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
  await call('settings.update', { provider: 'custom', customBaseUrl: `http://127.0.0.1:${port}/v1`, customModel: 'mock-large' })
  // Agents rest on a low battery or a busy Mac; this test must not depend on either.
  await call('ic.saveSettings', { restWhenBusy: false })
  await call('wf.updateSettings', { adaptive: false })
  taskId = ((await call('tasks.add', { title: 'Planning' })) as { id: number }).id
})
test.afterAll(async () => {
  await app?.close()
  server?.close()
})

const call = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const)

test('Agent Workforce: overview, departments, directory, a mission with parallel work, approval, verification, collaboration and performance', async () => {
  // Opened from the Branches section like every other branch.
  // Opened from AGENT in the Systems navigation.
  const mods = page.getByTestId('system-modules-workforce')
  if (!(await mods.isVisible())) await page.getByTestId('system-toggle-workforce').click()
  await page.getByTestId('system-modules-workforce').getByRole('button', { name: /^Agent Workforce/ }).click()
  const wf = page.getByTestId('agent-workforce')
  await expect(wf).toBeVisible()
  await expect(page.getByTestId('wf-overview')).toContainText('Registered agents')
  await expect(page.getByTestId('wf-network')).toBeVisible()
  await expect(page.getByTestId('wf-node-web-research')).toBeVisible()
  await page.screenshot({ path: 'test-results/workforce-overview.png' })

  // Departments and the directory.
  await wf.getByRole('button', { name: 'Departments' }).click()
  await expect(page.getByTestId('wf-department-research')).toContainText('Director of Research Intelligence')
  await wf.getByRole('button', { name: 'Agent Directory' }).click()
  await wf.getByLabel('Search agents').fill('fact')
  await page.getByTestId('wf-agent-fact-verification').click()
  await expect(page.getByTestId('wf-agent-name')).toContainText('Fact Verification Agent')
  await expect(page.getByTestId('wf-agent-profile')).toContainText('Tool permissions')
  await expect(page.getByTestId('wf-agent-profile')).toContainText('web_search')

  // Mission Control: a natural-language objective.
  await wf.getByRole('button', { name: 'Mission Control' }).click()
  await page.getByTestId('wf-new-mission').click()
  await wf.getByLabel('Mission objective').fill('Work out whether switching suppliers saves money, assess demand, and tidy my planning task accordingly.')
  await page.getByTestId('wf-start-mission').click()
  await expect(page.getByTestId('wf-task-graph')).toBeVisible({ timeout: 20000 })
  // Independent analyses run at the same time; the dependent task waits.
  await expect(page.locator('[data-testid="wf-task-t1"][data-status="running"]')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('[data-testid="wf-task-t2"][data-status="running"]')).toBeVisible()
  await expect(page.locator('[data-testid="wf-task-t3"][data-status="pending"]')).toBeVisible()
  await page.screenshot({ path: 'test-results/workforce-mission-running.png' })

  // The operations agent asks before changing anything.
  await expect(page.getByTestId('wf-mission-approvals')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('wf-mission-approvals')).toContainText('Rename task')
  await expect(page.getByTestId('wf-mission-approvals')).toContainText('Reversible')
  expect(((await call('tasks.list')) as { title: string }[]).some((t) => t.title === 'Planning')).toBe(true)
  await page.screenshot({ path: 'test-results/workforce-approval.png' })
  await page.getByTestId('wf-approve').click()

  // Completed: verified where checkable, the real task renamed, the deliverable shown.
  await expect(page.getByTestId('wf-deliverable')).toBeVisible({ timeout: 25000 })
  await expect(page.getByTestId('wf-deliverable')).toContainText('the task list was updated')
  await expect(page.getByTestId('wf-mission-detail')).toContainText('completed')
  expect(((await call('tasks.list')) as { title: string }[]).some((t) => t.title === 'Planning (decided by the workforce)')).toBe(true)
  await page.getByTestId('wf-task-t1').click()
  await expect(page.getByTestId('wf-task-inspector')).toContainText('recomputed 84 = claimed 84')
  await page.screenshot({ path: 'test-results/workforce-mission-done.png' })
  const missions = (await call('wf.missions')) as { id: string; usedInput: number }[]
  expect(missions[0].usedInput).toBeGreaterThan(0)
  expect(seen.plan).toBe(1)

  // Collaboration and performance read the same records.
  await wf.getByRole('button', { name: 'Collaboration' }).click()
  await expect(page.getByTestId('wf-msg-finding').first()).toContainText('Saving estimate')
  await wf.getByRole('button', { name: 'Performance' }).click()
  await expect(page.getByTestId('wf-performance')).toContainText('Business Development Agent')
  await expect(page.getByTestId('wf-performance')).toContainText('Verification success')
  await page.screenshot({ path: 'test-results/workforce-performance.png' })

  // The branch reports its health from the real service.
  const b = (await call('branches.detail', 'workforce')) as { facts: { label: string; value: string }[] }
  expect(b.facts.find((f) => f.label === 'Agents')?.value).toBe('49') // 7 directors + 42 specialists
  expect(errors).toEqual([])
})

test('Mission Control: pause and cancel a mission; settings and background missions', async () => {
  const m = (await call('wf.createMission', { objective: 'A second mission to pause and then cancel please' })) as { id: string }
  if (!(await page.getByTestId('agent-workforce').isVisible())) {
    if (!(await page.getByTestId('system-modules-workforce').isVisible())) await page.getByTestId('system-toggle-workforce').click()
    await page.getByTestId('system-modules-workforce').getByRole('button', { name: /^Agent Workforce/ }).click()
  }
  await page.getByTestId('agent-workforce').getByRole('button', { name: 'Mission Control' }).click()
  await page.getByTestId(`wf-mission-${m.id}`).click()
  await page.getByTestId('wf-pause').click()
  await expect(page.getByTestId('wf-mission-detail')).toContainText('paused')
  await page.getByTestId('wf-cancel').click()
  await expect(page.getByTestId('wf-mission-detail')).toContainText('cancelled')
  await page.getByLabel('Workforce settings').click()
  await expect(page.getByTestId('wf-settings')).toContainText('Model routing')
  await page.getByLabel('Background mission title').fill('Morning project review')
  await page.getByLabel('Background mission objective').fill('Check active projects for missed deadlines and prepare recommendations')
  await page.getByRole('button', { name: /Add background mission/ }).click()
  await expect(page.getByTestId('wf-schedules')).toContainText('Morning project review')
  const jobs = (await call('jobs.list')) as { title: string; recur: string | null }[]
  expect(jobs.some((j) => j.title === 'Workforce schedule: Morning project review' && j.recur === 'daily@07:30')).toBe(true)
  expect(errors).toEqual([])
})
