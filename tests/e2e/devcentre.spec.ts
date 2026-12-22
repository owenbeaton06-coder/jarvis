// Development Centre end to end, in a throwaway profile on a throwaway git project (never your data): open
// it from the Feature Hub; open a folder; browse, edit and save in Monaco (and refuse to overwrite a file
// that changed on disk); a real terminal; search (credentials never searched); git status, pre-commit
// review and commit (push refused without confirmation); live TypeScript diagnostics from the language
// server; the Node.js debugger stopping at a breakpoint with variables; running tests with parsed counts
// and history; path escapes refused; the performance panel. Claude Code is exercised for real (two small
// turns) when it is installed on this Mac: read-only answers, and an edit that waits for approval.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let app: ElectronApplication
let page: Page
const errors: string[] = []
const dataDir = mkdtempSync(join(tmpdir(), 'jarvis-dev-e2e-'))
const proj = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-dev-proj-')))
const call = <T = unknown>(method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).jarvis.call(m, ...(a as unknown[])), [method, args] as const) as Promise<T> // eslint-disable-line @typescript-eslint/no-explicit-any

function makeProject() {
  const w = (p: string, s: string) => (mkdirSync(join(proj, p, '..'), { recursive: true }), writeFileSync(join(proj, p), s))
  w('README.md', 'Sample project for the Development Centre test.\n')
  w('package.json', JSON.stringify({ name: 'sample', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2))
  w('src/math.js', 'export function add(a, b) {\n  return a + b\n}\n')
  w('src/broken.ts', 'const n: number = "not a number"\nexport default n\n')
  w('src/program.js', "let total = 0\nfor (let i = 1; i <= 3; i++) {\n  total += i\n}\nconsole.log('total is', total)\n")
  w('test/math.test.js', "import { test } from 'node:test'\nimport assert from 'node:assert'\nimport { add } from '../src/math.js'\ntest('adds', () => assert.equal(add(2, 3), 5))\ntest('adds negatives', () => assert.equal(add(-2, -3), -5))\n")
  w('.env', 'SECRET_TOKEN=do-not-index-me-123\n')
  w('.gitignore', '.env\nnode_modules\n')
  const g = (...a: string[]) => execFileSync('git', ['-C', proj, ...a], { stdio: 'ignore' })
  g('init', '-q', '-b', 'main')
  g('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'add', '-A')
  g('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial')
  g('config', 'user.name', 'Test')
  g('config', 'user.email', 'test@example.invalid')
}

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

test.beforeAll(async () => {
  makeProject()
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v
  app = await electron.launch({ args: [join(import.meta.dirname, '../../out/main/index.js')], env: { ...env, JARVIS_USER_DATA: dataDir, JARVIS_NO_MIC: '1', JARVIS_TEST_NO_LOGIN: '1', JARVIS_TEST_DEV_FOLDER: proj } })
  for (let i = 0; i < 120 && !page; i++) {
    page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') as Page
    if (!page) await new Promise((r) => setTimeout(r, 250))
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => void d.accept())
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.waitForSelector('text=J.A.R.V.I.S.')
  if (await page.getByText('System config').isVisible()) await page.keyboard.press('Escape')
})
test.afterAll(async () => {
  await app?.close()
})

test('opens from the Feature Hub and opens a project folder', async () => {
  await page.getByTestId('all-features').click()
  await page.getByPlaceholder('Search features').fill('development')
  await page.getByTestId('feature-dev-centre').first().click()
  await expect(page.getByTestId('dev-centre')).toBeVisible()
  if (!(await page.getByTestId('dev-open-folder').isVisible())) await page.getByTestId('dev-nav-projects').click()
  await page.getByTestId('dev-open-folder').click()
  await expect(page.getByTestId('dev-project-name')).toHaveText(proj.split('/').pop()!)
  await expect(page.getByTestId('dev-tree').getByText('README.md')).toBeVisible()
})

test('edits and saves a file in Monaco; refuses to overwrite a file changed on disk', async () => {
  await page.getByTestId('dev-file-src').click()
  await page.getByTestId('dev-file-src/math.js').click()
  await expect(page.getByTestId('dev-editor').locator('.view-lines')).toContainText('return a + b')
  await page.getByTestId('dev-editor').locator('.view-lines').click()
  await page.keyboard.press('Meta+End')
  await page.keyboard.type('// edited in JARVIS\n')
  await page.keyboard.press('Meta+s')
  await expect.poll(() => readFileSync(join(proj, 'src/math.js'), 'utf8')).toContain('// edited in JARVIS')
  // A save based on an old copy is refused, not silently written.
  const f = await call<{ mtime: number }>('dev.read', proj, 'src/math.js')
  writeFileSync(join(proj, 'src/math.js'), readFileSync(join(proj, 'src/math.js'), 'utf8') + '// changed elsewhere\n')
  const r = await call<{ ok: boolean; conflict?: string }>('dev.write', proj, 'src/math.js', 'clobber', f.mtime - 5000)
  expect(r.ok).toBe(false)
  expect(readFileSync(join(proj, 'src/math.js'), 'utf8')).toContain('changed elsewhere')
})

test('paths outside the project and unopened folders are refused', async () => {
  await expect(call('dev.read', proj, '../../../etc/hosts')).rejects.toThrow(/outside the project/)
  await expect(call('dev.ls', tmpdir(), '')).rejects.toThrow(/Open that folder/)
})

test('a real terminal runs shell commands in the project', async () => {
  await page.getByTestId('dev-bottom-terminal').click()
  const term = page.locator('[data-testid^="dev-term-"]').first()
  await expect(term).toBeVisible()
  await term.click()
  await page.keyboard.type('echo "jarvis-$((40+2))" && pwd\n')
  const ts = await call<{ id: number }[]>('dev.term.list', proj)
  await expect.poll(async () => call<string>('dev.term.snapshot', ts[0].id), { timeout: 20_000 }).toContain('jarvis-42')
  expect(await call<string>('dev.term.snapshot', ts[0].id)).toContain(proj)
})

test('search finds code but never credentials', async () => {
  await page.getByTestId('dev-nav-search').click()
  await page.getByTestId('dev-search-input').fill('total')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('dev-search-results')).toContainText('src/program.js')
  const secret = await call<unknown[]>('dev.search', proj, 'do-not-index-me')
  expect(secret).toEqual([])
  expect(await call<string[]>('dev.files', proj)).not.toContain('.env')
})

test('git: status, pre-commit review, commit; push needs confirmation', async () => {
  writeFileSync(join(proj, 'src/debug.js'), "console.log('leftover')\n")
  await page.getByTestId('dev-nav-git').click()
  await page.getByTestId('dev-stage-all').click()
  await page.getByTestId('dev-git-review').click()
  await expect(page.getByTestId('dev-review')).toContainText('Leftover debugging')
  await page.getByTestId('dev-commit-msg').fill('Edit math and add debug helper')
  await page.getByTestId('dev-commit').click()
  await expect.poll(() => execFileSync('git', ['-C', proj, 'log', '-1', '--format=%s']).toString().trim()).toBe('Edit math and add debug helper')
  await expect(call('dev.git.push', proj, false)).rejects.toThrow(/confirmation/)
})

test('live TypeScript diagnostics from the language server', async () => {
  await page.getByTestId('dev-nav-files').click()
  await page.getByTestId('dev-file-src/broken.ts').click()
  await page.getByTestId('dev-bottom-problems').click()
  await expect(page.getByTestId('dev-problems')).toContainText(/not assignable to type 'number'/, { timeout: 60_000 })
  expect((await call<{ id: string; running: boolean }[]>('dev.lsp.servers', proj)).find((s) => s.id === 'typescript')?.running).toBe(true)
})

test('the debugger stops at a breakpoint and shows variables', async () => {
  const st = await call<{ id: number }>('dev.debug.start', proj, 'src/program.js', [], { 'src/program.js': [3] })
  await page.getByTestId('dev-nav-debug').click()
  await expect(page.getByTestId('dev-debug-status')).toContainText('paused', { timeout: 30_000 })
  await expect(page.getByTestId('dev-debug-vars')).toContainText('total')
  await page.getByTestId('dev-debug-continue').click()
  await expect(page.getByTestId('dev-debug-status')).toContainText('paused')
  // Second stop on line 3: total is now 1.
  await expect(page.getByTestId('dev-debug-vars')).toContainText('1')
  await call('dev.debug.breakpoints', st.id, 'src/program.js', [])
  await page.getByTestId('dev-debug-continue').click()
  await expect(page.getByTestId('dev-debug-status')).toContainText('exited', { timeout: 20_000 })
  await page.getByTestId('dev-bottom-debug').click()
  await expect(page.getByTestId('dev-debug-console')).toContainText('total is 6')
})

test('runs the test suite and keeps history', async () => {
  await page.getByTestId('dev-nav-testing').click()
  await page.getByTestId('dev-test-all').click()
  await expect.poll(async () => (await call<{ passed: number; failed: number; ok: boolean }[]>('dev.test.history', proj))[0] ?? null, { timeout: 90_000 }).toMatchObject({ passed: 2, failed: 0, ok: true })
  await expect(page.getByTestId('dev-test-output')).toContainText('pass 2')
})

test('performance panel lists terminals and language servers', async () => {
  await page.getByTestId('dev-nav-performance').click()
  await expect(page.getByTestId('dev-perf')).toContainText('Terminals')
  const p = await call<{ terminals: number; languageServers: number; memoryMb: number }>('dev.perf')
  expect(p.terminals).toBeGreaterThanOrEqual(1)
  expect(p.languageServers).toBeGreaterThanOrEqual(1)
  expect(p.memoryMb).toBeGreaterThan(50)
})

test('Claude Code: read-only answers; an edit waits for approval', async () => {
  const inst = await call<{ found: boolean }>('dev.agent.install')
  test.skip(!inst.found || process.env.JARVIS_TEST_SKIP_CLAUDE === '1', 'Claude Code is not installed on this Mac')
  await page.getByTestId('dev-agent-mode').selectOption('read-only')
  await page.getByTestId('dev-agent-input').fill('Read README.md with the Read tool and reply with only its first word.')
  await page.getByTestId('dev-agent-send').click()
  await expect(page.getByTestId('dev-agent-log')).toContainText('Sample', { timeout: 120_000 })
  await expect(page.getByTestId('dev-agent-status')).toContainText(/Finished/, { timeout: 60_000 })
  // Approval mode: creating a file waits for you; nothing is written until you allow it.
  await page.getByTestId('dev-agent-mode').selectOption('approval')
  await page.getByTestId('dev-agent-input').fill('Create a file named hello.txt in the project root containing exactly: hi from jarvis. Use the Write tool. Do nothing else.')
  await page.getByTestId('dev-agent-send').click()
  await expect(page.getByTestId('dev-approval').last()).toContainText('Approval needed', { timeout: 120_000 })
  expect(existsSync(join(proj, 'hello.txt'))).toBe(false)
  await page.getByTestId('dev-approve').last().click()
  await expect.poll(() => existsSync(join(proj, 'hello.txt')), { timeout: 120_000 }).toBe(true)
  await expect(page.getByTestId('dev-agent-status')).toContainText(/Finished/, { timeout: 120_000 })
})

test('workflow: Architect plans, you approve, Claude Code implements, then checks, tests, review and a report', async () => {
  const inst = await call<{ found: boolean }>('dev.agent.install')
  test.skip(!inst.found || process.env.JARVIS_TEST_SKIP_CLAUDE === '1', 'Claude Code is not installed on this Mac')
  test.setTimeout(600_000)
  await page.getByTestId('dev-nav-agents').click()
  await page.getByTestId('dev-task-objective').fill('Add an exported function multiply(a, b) to src/math.js that returns a * b. Keep the change minimal; do not add tests or other files.')
  await page.getByTestId('dev-task-start').click()
  await expect(page.getByTestId('dev-task-plan')).toBeVisible({ timeout: 240_000 })
  expect(readFileSync(join(proj, 'src/math.js'), 'utf8')).not.toContain('multiply') // nothing changes before approval
  await page.getByTestId('dev-task-approve').click()
  // Approval mode: approve each edit Claude Code proposes until the task moves on.
  const deadline = Date.now() + 420_000
  while (Date.now() < deadline) {
    const t = (await call<{ stage: string }[]>('dev.task.list', proj))[0]
    if (['completed', 'failed', 'cancelled'].includes(t.stage)) break
    const pending = page.getByTestId('dev-approve')
    if (await pending.count()) await pending.first().click().catch(() => undefined)
    await page.waitForTimeout(1500)
  }
  const t = (await call<{ stage: string; files: string[]; report: string | null; tests: { passed: number; failed: number } | null }[]>('dev.task.list', proj))[0]
  expect(t.stage).toBe('completed')
  expect(t.files).toContain('src/math.js')
  expect(readFileSync(join(proj, 'src/math.js'), 'utf8')).toMatch(/export function multiply/)
  expect(t.tests).toMatchObject({ failed: 0 })
  expect(t.report).toMatch(/Files changed/)
  await expect(page.getByTestId('dev-task-report')).toBeVisible()
})

test('no renderer errors', () => {
  expect(errors.filter((e) => !/ResizeObserver loop/.test(e))).toEqual([])
})
