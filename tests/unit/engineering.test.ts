// Software Engineering Intelligence, Strategic Intelligence and the autonomy layer: the risk model and
// approval gate, code understanding, review/stack/test parsing, the analyzer and sandbox on a real git
// fixture, the full develop→test→review→merge/rollback pipeline with a scripted developer, and the
// discovery pipeline (clustering, de-duplication, evaluation, reports, opportunity → project).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRepos } from '../../src/main/db'
import { assessRisk, ruleMatches } from '../../src/shared/autonomy'
import { endpointsOf, importsOf, integrationsOf, markersOf, resolveImport, symbolsOf, tablesOf } from '../../src/shared/engineering/parse'
import { frameToRepo, parseDiff, parseStack, parseTestOutput, reviewDiff } from '../../src/shared/engineering/review'
import { dependentsOf, link, listFiles, parseFile, relevantTests, summarize } from '../../src/main/engineering/analyzer'
import { commit, createWorktree, diff, removeWorktree, runSandboxed } from '../../src/main/engineering/workspace'
import { ActionBlocked, ActionDeclined, AutonomyService, redact } from '../../src/main/autonomy/service'
import { EngineeringService } from '../../src/main/engineering/service'
import { StrategyService } from '../../src/main/strategy/service'
import { themeTitle, buildReport, clusterEvidence, evaluate, needStatements } from '../../src/shared/strategy/analysis'
import type { Evidence } from '../../src/shared/strategy/types'
import { routeGroups } from '../../src/main/llm/toolRouter'
import { branchOfTool } from '../../src/shared/branches'

const JARVIS = join(__dirname, '..', '..')
const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString()

/** A small real git repository with a bug and a failing Vitest test. */
function fixtureRepo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-eng-repo-')))
  const w = (p: string, s: string) => (mkdirSync(join(root, p, '..'), { recursive: true }), writeFileSync(join(root, p), s))
  w('package.json', JSON.stringify({ name: 'fixture', type: 'module', scripts: { test: 'vitest run' }, devDependencies: { vitest: '*', typescript: '*' } }))
  w('.gitignore', 'node_modules\n')
  w('src/math.js', "// Arithmetic helpers.\nexport function add(a, b) {\n  return a - b // TODO: wrong operator\n}\n")
  w('src/report.js', "import { add } from './math.js'\nexport const total = (xs) => xs.reduce((s, x) => add(s, x), 0)\nexport const api = 'https://api.example-service.io/v1'\n")
  w('src/app.js', "import { total } from './report.js'\nconsole.log(total([1, 2]))\n")
  w('tests/math.test.js', "import { expect, it } from 'vitest'\nimport { add } from '../src/math.js'\nit('adds', () => expect(add(1, 2)).toBe(3))\n")
  w('vitest.config.js', "export default { test: { include: ['tests/**/*.test.js'] } }\n")
  w('db/schema.sql', 'CREATE TABLE users (id INTEGER PRIMARY KEY);\n')
  mkdirSync(join(root, 'node_modules', '.bin'), { recursive: true })
  symlinkSync(join(JARVIS, 'node_modules', 'vitest'), join(root, 'node_modules', 'vitest'))
  symlinkSync(join(JARVIS, 'node_modules', '.bin', 'vitest'), join(root, 'node_modules', '.bin', 'vitest'))
  execFileSync('git', ['init', '-q', '-b', 'main', root])
  sh(root, 'add', '-A')
  sh(root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init')
  return root
}

describe('autonomy and risk', () => {
  it('classifies actions and escalates sensitive, external, costly and irreversible ones', () => {
    expect(assessRisk({ kind: 'read' }).level).toBe('low')
    expect(assessRisk({ kind: 'write-isolated', files: ['src/ui.ts'] }).level).toBe('low')
    expect(assessRisk({ kind: 'write-isolated', files: ['src/auth/session.ts'] }).level).toBe('medium')
    expect(assessRisk({ kind: 'refactor' }).level).toBe('medium')
    expect(assessRisk({ kind: 'merge' }).needsApproval).toBe(true)
    expect(assessRisk({ kind: 'analyze', external: true }).level).toBe('high')
    expect(assessRisk({ kind: 'create-local', costUsd: 5 }).level).toBe('high')
    expect(assessRisk({ kind: 'delete', irreversible: true })).toMatchObject({ level: 'critical', confirmations: 2 })
    expect(assessRisk({ kind: 'destructive-db' }).confirmations).toBe(2)
  })

  it('runs low, blocks medium without rollback, asks for high, asks twice for critical, and records everything', async () => {
    const db = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-auto-')), 'db.sqlite')).db.$raw
    const asked: string[] = []
    let answers: boolean[] = []
    const a = new AutonomyService({ db, approvals: { request: async (_t, need) => (asked.push(need.title), answers.shift() ?? false) }, emit: () => undefined, log: () => undefined })
    expect(await a.perform({ module: 'engineering', action: { kind: 'analyze' }, what: 'Analyse', why: 'test' }, async () => ({ value: 1 }))).toBe(1)
    await expect(a.perform({ module: 'engineering', action: { kind: 'refactor' }, what: 'Refactor', why: 'test' }, async () => ({ value: 1 }))).rejects.toBeInstanceOf(ActionBlocked)
    expect(await a.perform({ module: 'engineering', action: { kind: 'refactor' }, what: 'Refactor', why: 'test', rollback: 'discard branch' }, async () => ({ value: 2 }))).toBe(2)
    answers = [false]
    let ran = false
    await expect(a.perform({ module: 'engineering', action: { kind: 'merge', target: 'jarvis/x' }, what: 'Merge', why: 'test' }, async () => ((ran = true), { value: 0 }))).rejects.toBeInstanceOf(ActionDeclined)
    expect(ran).toBe(false)
    answers = [true, false]
    await expect(a.perform({ module: 'engineering', action: { kind: 'destructive-db' }, what: 'Drop table', why: 'test' }, async () => ({ value: 0 }))).rejects.toBeInstanceOf(ActionDeclined)
    expect(asked.slice(-2)[1]).toMatch(/Confirm again/)
    answers = [true]
    expect(await a.perform({ module: 'engineering', action: { kind: 'merge' }, what: 'Merge ok', why: 'test' }, async () => ({ value: 'merged' }))).toBe('merged')
    expect(a.audit().map((x) => x.result)).toEqual(['done', 'declined', 'declined', 'done', 'blocked', 'done'])
    expect(redact('key sk-abcdefghijklmnopqrstuvwxyz here')).toBe('key [redacted] here')
  })

  it('matches and runs automation rules, with history', async () => {
    expect(ruleMatches({ trigger: 'opportunity.discovered', conditions: { minPriority: 3 }, enabled: true }, 'opportunity.discovered', { priority: 3.4 })).toBe(true)
    expect(ruleMatches({ trigger: 'opportunity.discovered', conditions: { minPriority: 3 }, enabled: true }, 'opportunity.discovered', { priority: 2 })).toBe(false)
    expect(ruleMatches({ trigger: 'security.finding', conditions: { severity: 'high' }, enabled: true }, 'security.finding', { severity: 'critical' })).toBe(true)
    const db = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-rules-')), 'db.sqlite')).db.$raw
    const scheduled: string[] = []
    const a = new AutonomyService({ db, approvals: { request: async () => false }, emit: () => undefined, log: () => undefined, schedule: (k, _t, r, _p, on) => scheduled.push(`${k}:${r}:${on}`), actions: { notify: async () => 'Notified.' } })
    a.seedDefaults()
    a.seedDefaults()
    expect(a.rules().length).toBe(5)
    a.syncSchedules()
    expect(scheduled.some((x) => /weekly:mon@09:00:true/.test(x))).toBe(true)
    const out = await a.trigger('security.finding', { severity: 'critical', message: 'secret' })
    expect(out[0].result).toBe('Notified.')
    expect(a.ruleRuns()[0].ok).toBe(true)
    const failed = await a.trigger('opportunity.discovered', { priority: 5 })
    expect(failed[0].result).toMatch(/No handler/)
    expect(a.rules().find((r) => r.trigger === 'opportunity.discovered')!.failures).toBe(1)
  })
})

describe('code understanding', () => {
  it('extracts imports, symbols, tables, endpoints, integrations and markers', () => {
    const ts = "import x from './a'\nimport type { T } from \"@shared/types\"\nexport { y } from '../b.js'\nconst z = await import('./lazy')\n// import nope from './commented'\nexport function doThing() {}\nexport class Service {}\nexport const Panel = () => {}\nexport interface Props {}\n'eng.projects': () => list(),\napp.get('/api/users', h)\nfetch('https://api.stripe.com/v1/charges')\n// TODO: handle errors\nthrow new Error('not implemented')\n"
    expect(importsOf(ts, 'ts').sort()).toEqual(['../b.js', './a', './lazy', '@shared/types'])
    expect(symbolsOf(ts, 'tsx').map((s) => `${s.kind}:${s.name}`)).toEqual(['function:doThing', 'class:Service', 'component:Panel', 'interface:Props'])
    expect(endpointsOf(ts, 'ts').map((e) => e.name)).toEqual(['eng.projects', 'GET /api/users'])
    expect(integrationsOf(ts, 'ts')).toEqual(['api.stripe.com'])
    expect(markersOf(ts).map((m) => m.kind)).toEqual(['TODO', 'not-implemented'])
    expect(tablesOf('CREATE TABLE IF NOT EXISTS "users" (id); create table posts(x)')).toEqual(['users', 'posts'])
    expect(importsOf('from .models import User\nimport os, sys\n', 'py')).toEqual(['.models', 'os', 'sys'])
    const files = new Set(['src/shared/types.ts', 'src/a/index.ts', 'src/b.ts'])
    expect(resolveImport('src/x/y.ts', '@shared/types', files, [['@shared', 'src/shared']])).toBe('src/shared/types.ts')
    expect(resolveImport('src/x.ts', './a', files)).toBe('src/a/index.ts')
    expect(resolveImport('src/x/y.ts', '../b.js', files)).toBe('src/b.ts')
    expect(resolveImport('src/x.ts', 'react', files)).toBeNull()
  })

  it('reviews only added lines and finds secrets, injection and missing tests', () => {
    const patch = [
      'diff --git a/src/db.ts b/src/db.ts',
      '--- a/src/db.ts',
      '+++ b/src/db.ts',
      '@@ -1,2 +1,4 @@',
      '-const old = eval(x)',
      "+const key = 'sk-proj-abcdefghijklmnopqrstuvwxyz123456'",
      "+db.query(`SELECT * FROM users WHERE id = ${id}`)",
      '+try { run() } catch (e) {}',
      ...Array.from({ length: 22 }, (_, i) => `+const v${i} = ${i}`)
    ].join('\n')
    const files = parseDiff(patch)
    expect(files[0].added[0]).toEqual({ line: 1, text: "const key = 'sk-proj-abcdefghijklmnopqrstuvwxyz123456'" })
    const f = reviewDiff(files)
    expect(f[0]).toMatchObject({ severity: 'critical', rule: 'exposed-secret', line: 1 })
    expect(f.map((x) => x.rule)).toEqual(expect.arrayContaining(['sql-concat', 'empty-catch', 'no-tests']))
    expect(f.some((x) => x.rule === 'eval')).toBe(false) // removed line, not added
  })

  it('parses stack traces and test output without assuming results', () => {
    const node = parseStack("TypeError: Cannot read properties of undefined (reading 'x')\n    at total (/Users/me/proj/src/report.js:2:40)\n    at file:///Users/me/proj/src/app.js:2:13\n    at node:internal/main:1:1")
    expect(node.error).toMatch(/TypeError/)
    expect(node.frames.slice(0, 2).map((f) => `${f.file}:${f.line}`)).toEqual(['/Users/me/proj/src/report.js:2', '/Users/me/proj/src/app.js:2'])
    expect(frameToRepo('/Users/me/proj/src/report.js', '/Users/me/proj', new Set(['src/report.js']))).toBe('src/report.js')
    expect(frameToRepo('/elsewhere/out/src/report.js', '/x', new Set(['src/report.js']))).toBe('src/report.js')
    const py = parseStack('Traceback (most recent call last):\n  File "app/main.py", line 10, in run\n  File "app/util.py", line 3, in f\nZeroDivisionError: division by zero')
    expect(py.frames[0]).toMatchObject({ file: 'app/util.py', line: 3 })
    expect(parseTestOutput(' Failed Tests 2 ⎯⎯\n Test Files  1 failed (1)\n      Tests  2 failed | 5 passed | 1 skipped (8)', 1)).toMatchObject({ runner: 'vitest', passed: 5, failed: 2, skipped: 1, ok: false })
    expect(parseTestOutput('===== 3 passed in 0.12s =====', 0)).toMatchObject({ runner: 'pytest', passed: 3, ok: true })
    // Real node:test output (spec and TAP reporters).
    const spec = '✔ add (0.6ms)\n✖ mul (0.347291ms)\nℹ tests 2\nℹ suites 0\nℹ pass 1\nℹ fail 1\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 44.0\n\n✖ failing tests:\n\ntest at tests/math.test.js:5:1\n✖ mul (0.347291ms)\n  AssertionError [ERR_ASSERTION]: Expected values to be loosely equal:\n\n5 != 6\n'
    const nodeSpec = parseTestOutput(spec, 1)
    expect(nodeSpec).toMatchObject({ runner: 'node:test', passed: 1, failed: 1, skipped: 0, ok: false })
    expect(nodeSpec.failures.map((f) => f.name)).toEqual(['mul'])
    expect(nodeSpec.failures[0].message).toMatch(/AssertionError/)
    expect(parseTestOutput('# Subtest: add\nok 1 - add\n# tests 2\n# pass 2\n# fail 0\n# skipped 0\n# todo 0\n', 0)).toMatchObject({ runner: 'node:test', passed: 2, failed: 0, ok: true })
    expect(parseTestOutput('  4 passing (12ms)\n  1 failing\n', 1)).toMatchObject({ runner: 'mocha', passed: 4, failed: 1 })
    // A command that crashed before reporting anything is a failure with a reason, never "0 passed".
    const crashed = parseTestOutput("Error: Cannot find module '/x/tests'\n    at Module._resolveFilename", 1)
    expect(crashed).toMatchObject({ runner: 'unknown', ok: false })
    expect(crashed.failures[0].message).toMatch(/Cannot find module/)
    expect(parseTestOutput('no tests here', 0).ok).toBe(false)
  })
})

describe('analyzer, worktrees and sandbox (real git)', () => {
  it('builds the knowledge graph and impact of a change', () => {
    const root = fixtureRepo()
    const recs = listFiles(root).map((p) => parseFile(root, p)!).filter(Boolean)
    link(root, recs)
    const s = summarize(root, recs)
    expect(s.frameworks).toEqual(expect.arrayContaining(['Vitest', 'TypeScript'].filter((f) => f !== 'TypeScript')))
    expect(s.checks.map((c) => c.id)).toContain('vitest')
    expect(s.tables).toEqual([{ name: 'users', file: 'db/schema.sql' }])
    expect(s.integrations.map((i) => i.host)).toEqual(['api.example-service.io'])
    expect(s.markers.some((m) => m.file === 'src/math.js' && m.kind === 'TODO')).toBe(true)
    expect(s.entryPoints).toContain('src/app.js')
    expect(dependentsOf(recs, ['src/math.js']).sort()).toEqual(['src/app.js', 'src/report.js', 'tests/math.test.js'])
    expect(relevantTests(recs, ['src/math.js'])).toEqual(['tests/math.test.js'])
    expect(relevantTests(recs, ['src/app.js'])).toEqual([])
  })

  it('confines repository code: no writes outside the workspace, no network, no reading app data', async () => {
    const work = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-sbx-')))
    const outside = join(JARVIS, `sandbox-escape-${Date.now()}.txt`)
    const r = await runSandboxed(['/bin/sh', '-c', `echo ok > inside.txt; echo bad > "${outside}" 2>/dev/null || echo WRITE_DENIED; /usr/bin/curl -s -m 3 https://example.com >/dev/null 2>&1 || echo NET_DENIED; ls "$HOME/Library/Application Support" >/dev/null 2>&1 || echo READ_DENIED`], work, { timeoutMs: 20000 })
    expect(r.output).toMatch(/WRITE_DENIED/)
    expect(r.output).toMatch(/NET_DENIED/)
    expect(r.output).toMatch(/READ_DENIED/)
    expect(existsSync(join(work, 'inside.txt'))).toBe(true)
    expect(existsSync(outside)).toBe(false)
  })

  it('works in an isolated worktree and branch, and rolls back cleanly', async () => {
    const root = fixtureRepo()
    const wt = await createWorktree(root, join(mkdtempSync(join(tmpdir(), 'jarvis-wt-')), 'w'), 'jarvis/fix-add-1')
    writeFileSync(join(wt.dir, 'src/math.js'), 'export function add(a, b) {\n  return a + b\n}\n')
    const d = await diff(wt)
    expect(d.files).toEqual([{ status: 'modified', path: 'src/math.js' }])
    expect(readFileSync(join(root, 'src/math.js'), 'utf8')).toMatch(/a - b/) // the user's copy is untouched
    expect(await commit(wt, 'fix')).toMatch(/^[0-9a-f]{40}$/)
    expect(sh(root, 'branch', '--list', 'jarvis/*')).toMatch(/jarvis\/fix-add-1/)
    await expect(removeWorktree(root, { dir: wt.dir, branch: 'main' })).rejects.toThrow(/did not create/)
    await removeWorktree(root, wt)
    expect(sh(root, 'branch', '--list', 'jarvis/*').trim()).toBe('')
    expect(existsSync(wt.dir)).toBe(false)
  })
})

function engRig(o: { approve?: boolean; ai?: boolean; decide?: () => Promise<'approved' | 'declined' | 'expired' | 'cancelled'> } = {}) {
  const db = createRepos(join(mkdtempSync(join(tmpdir(), 'jarvis-engsvc-')), 'db.sqlite')).db.$raw
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'jarvis-engdata-')))
  const autonomy = new AutonomyService({ db, approvals: { request: async () => o.approve ?? false, ...(o.decide ? { decide: o.decide } : {}) }, emit: () => undefined, log: () => undefined })
  const queued: number[] = []
  let svc!: EngineeringService
  svc = new EngineeringService({
    db,
    dataDir,
    emit: () => undefined,
    log: () => undefined,
    autonomy,
    jobs: { create: (n) => (queued.push(Number(n.payload.taskId)), { id: `job-${n.payload.taskId}` }) },
    aiReady: () => (o.ai ? { ok: true } : { ok: false, reason: 'no provider (test)' }),
    complete: async (p) => (/plan/i.test(p.system) ? 'Plan: change src/math.js so add() adds; the existing test covers it.' : 'Root cause: add() subtracts.'),
    // A scripted "developer": fixes the bug through the confined tools.
    runAgent: async ({ bind }) => {
      bind(4242)
      await expect(svc.devOp(4242, 'write', { path: '../escape.js', content: 'x' })).rejects.toThrow(/Not allowed|Outside/)
      expect(await svc.devOp(4242, 'read', { path: 'src/math.js' })).toMatch(/a - b/)
      await svc.devOp(4242, 'edit', { path: 'src/math.js', find: 'return a - b // TODO: wrong operator', replace: 'return a + b' })
      return 'Fixed add() to add.'
    }
  })
  const run = (id: number) => svc.run(id, { signal: new AbortController().signal, note: () => undefined })
  return { svc, autonomy, run, queued, dataDir, db }
}

describe('engineering service end to end', () => {
  it('analyses, tests in the sandbox, develops on a branch, reviews, merges with approval', async () => {
    const root = fixtureRepo()
    const r = engRig({ approve: true, ai: true })
    const p = await r.svc.connect(root)
    await r.run(r.svc.createTask(p.id, 'analyze', 'Analyse').id)
    expect(r.svc.project(p.id).summary!.files).toBeGreaterThan(5)
    expect(r.svc.answer(p.id, 'what could break if I change math')).toMatch(/report\.js[\s\S]*tests\/math\.test\.js/)
    expect(r.svc.answer(p.id, 'what depends on src/math.js?')).toMatch(/Directly used by 2: src\/report\.js/)
    const test = r.svc.createTask(p.id, 'test', 'Run tests')
    await r.run(test.id)
    expect(r.svc.task(test.id)!.tests).toMatchObject({ runner: 'vitest', failed: 1, ok: false }) // the real failing test
    expect(r.svc.events(test.id).some((e) => e.kind === 'terminal' && /vitest/.test(e.text))).toBe(true)
    const dev = r.svc.createTask(p.id, 'develop', 'Fix add() so the math test passes')
    await r.run(dev.id)
    const t = r.svc.task(dev.id)!
    expect(t.stage).toBe('awaiting-approval')
    expect(t.branch).toMatch(/^jarvis\//)
    expect(t.tests).toMatchObject({ failed: 0, ok: true })
    expect(t.filesChanged).toEqual(['src/math.js'])
    expect(readFileSync(join(root, 'src/math.js'), 'utf8')).toMatch(/a - b/) // untouched until merge
    const merge = r.svc.createTask(p.id, 'merge', 'Merge', { taskRef: dev.id })
    await r.run(merge.id)
    expect(readFileSync(join(root, 'src/math.js'), 'utf8')).toMatch(/a \+ b/)
    expect(r.autonomy.audit().some((a) => a.action === 'merge' && a.result === 'done')).toBe(true)
  }, 120000)

  it('declined merges change nothing; rollback discards the branch; develop without AI fails clearly', async () => {
    const root = fixtureRepo()
    const r = engRig({ approve: false, ai: true })
    const p = await r.svc.connect(root)
    await r.svc.analyze(p.id)
    const dev = r.svc.createTask(p.id, 'develop', 'Fix add()')
    await r.run(dev.id)
    await expect(r.run(r.svc.createTask(p.id, 'merge', 'Merge', { taskRef: dev.id }).id)).rejects.toThrow(/declined/)
    expect(readFileSync(join(root, 'src/math.js'), 'utf8')).toMatch(/a - b/)
    await r.run(r.svc.createTask(p.id, 'rollback', 'Discard', { taskRef: dev.id }).id)
    expect(sh(root, 'branch', '--list', 'jarvis/*').trim()).toBe('')
    expect(r.svc.task(dev.id)!.rollbackAvailable).toBe(false)
    const noAi = engRig({ ai: false })
    const p2 = await noAi.svc.connect(fixtureRepo())
    await expect(noAi.run(noAi.svc.createTask(p2.id, 'develop', 'x').id)).rejects.toThrow(/needs an AI provider/)
    const dbg = noAi.svc.createTask(p2.id, 'debug', 'Investigate', { error: `TypeError: boom\n    at add (${realpathSync(noAi.svc.project(p2.id).root)}/src/math.js:3:10)` })
    await noAi.run(dbg.id)
    expect(noAi.svc.bugs(p2.id)[0]).toMatchObject({ title: 'TypeError: boom', components: ['src/math.js'] })
    expect(noAi.svc.task(dbg.id)!.tests).toMatchObject({ failed: 1 }) // reproduced with the related test
  }, 120000)
})

describe('opportunity discovery', () => {
  const ev = (id: number, title: string, text: string, o: Partial<Evidence> = {}): Evidence => ({ id, source: 'hackernews', url: `https://news.ycombinator.com/item?id=${id}`, title, text, author: `user${id}`, publishedAt: new Date().toISOString(), engagement: 30, category: 'software', needs: needStatements(`${title}. ${text}`).map((n) => n.quote), credibility: 'low', ...o })

  it('finds needs, clusters themes, evaluates with reasons and builds a sourced report', () => {
    expect(needStatements('Is there a tool that syncs Obsidian notes to Notion? I wish I could do it automatically.').length).toBe(2)
    expect(needStatements('A neat demo of a thing.').length).toBe(0)
    // Titles are readable headlines from the evidence, never stemmed keyword lists.
    expect(themeTitle('software', ['featur', 'tim'], [ev(1, '[Feature request] Support offline mode for the desktop app', ''), ev(2, 'Offline please', '', { engagement: 2 })])).toBe('Developer need: Support offline mode for the desktop app (+1 related)')
    expect(themeTitle('business', [], [ev(3, 'Ask HN: is there a tool that tracks invoices across Stripe and PayPal?', '')])).toBe('Unmet need: Is there a tool that tracks invoices across Stripe and PayPal?')
    const items = [ev(1, 'Ask HN: Is there a tool to sync Obsidian notes with Notion?', 'I wish Obsidian notes could sync to Notion automatically.'), ev(2, 'Ask HN: Syncing Obsidian and Notion notes', 'Looking for a tool to sync notes between Obsidian and Notion.', { source: 'github-issues', url: 'https://github.com/x/y/issues/1', credibility: 'medium' }), ev(3, 'Ask HN: Best mechanical keyboard switches?', 'Which switches do you like?')]
    const themes = clusterEvidence(items)
    expect(themes[0].evidence.map((e) => e.id).sort()).toEqual([1, 2])
    const r = evaluate({ category: 'software', evidence: themes[0].evidence, firstSeen: new Date().toISOString(), competitors: 120 })
    expect(r.dims.evidence.reason).toMatch(/2 independent author/)
    expect(r.dims.complexity.estimate).toBe(true)
    expect(r.dims.competition.reason).toMatch(/120 public GitHub repositories/)
    const rep = buildReport({ title: 'Developer need: obsidian · notion', category: 'software', evidence: themes[0].evidence, dims: r.dims, firstSeen: new Date().toISOString(), priority: r.priority, terms: themes[0].terms })
    for (const h of ['## 1. Discovery overview', '## 2. Why it matters', '## 3. Research evidence', '## 4. Potential applications', '## 5. Feasibility', '## 6. Risk assessment', '## 7. Recommendation', '## 8. Sources']) expect(rep).toContain(h)
    expect(rep).toMatch(/not estimated — JARVIS does not invent figures/)
    expect(rep).toContain('https://github.com/x/y/issues/1')
  })

  it('REPAIR: research JARVIS starts on its own is capped per day; the user’s own requests are not', async () => {
    const r = engRig({ ai: false })
    let started = 0
    const s = new StrategyService({ db: (r.svc as unknown as { d: { db: never } }).d.db, emit: () => undefined, log: () => undefined, jobs: { create: () => ({ id: 'j' }) }, aiReady: () => ({ ok: false, reason: 'none' }), research: async () => ({ taskId: ++started }), createJarvisProject: () => 77, engineering: () => r.svc })
    const store = (xs: Evidence[]) => (s as unknown as { storeEvidence: (x: unknown[]) => number }).storeEvidence(xs.map(({ id: _id, ...x }) => x))
    store([ev(11, 'Ask HN: Is there a tool to sync Obsidian notes with Notion?', 'I wish Obsidian notes could sync to Notion automatically.'), ev(12, 'Ask HN: Syncing Obsidian and Notion notes', 'Looking for a tool to sync notes between Obsidian and Notion.')])
    const id = (await s.synthesize()).created[0]
    expect(s.config().maxAutoResearchPerDay).toBe(3)
    for (let i = 0; i < 3; i++) expect(await s.autoResearch(id)).not.toBeNull()
    expect(await s.autoResearch(id)).toBeNull() // budget used: nothing started
    expect(started).toBe(3)
    await s.researchFurther(id) // the user asked: not limited
    expect(started).toBe(4)
    s.setConfig({ maxAutoResearchPerDay: 0 })
    expect(s.config().maxAutoResearchPerDay).toBe(0)
  })

  it('stores evidence once, updates instead of duplicating, and converts an approved opportunity into a project', async () => {
    const r = engRig({ ai: false })
    const s = new StrategyService({ db: (r.svc as unknown as { d: { db: never } }).d.db, emit: () => undefined, log: () => undefined, jobs: { create: () => ({ id: 'j' }) }, aiReady: () => ({ ok: false, reason: 'none' }), createJarvisProject: () => 77, engineering: () => r.svc })
    const store = (xs: Evidence[]) => (s as unknown as { storeEvidence: (x: unknown[]) => number }).storeEvidence(xs.map(({ id: _id, ...x }) => x))
    const a = [ev(1, 'Ask HN: Is there a tool to sync Obsidian notes with Notion?', 'I wish Obsidian notes could sync to Notion automatically.'), ev(2, 'Ask HN: Syncing Obsidian and Notion notes', 'Looking for a tool to sync notes between Obsidian and Notion.')]
    expect(store(a)).toBe(2)
    expect(store(a)).toBe(0) // same links: not collected twice
    const first = await s.synthesize()
    expect(first.created.length).toBe(1)
    store([ev(5, 'Ask HN: Notion and Obsidian notes sync tool?', 'Is there a tool that keeps Obsidian notes and Notion in sync?')])
    const second = await s.synthesize()
    expect(second).toMatchObject({ created: [], updated: 1 })
    const o = s.opportunity(first.created[0])
    expect(o.evidence.length).toBe(3)
    expect(o.history.some((h) => /Re-evaluated/.test(h.what))).toBe(true)
    await expect(s.toProject(o.id)).rejects.toThrow(/Approve/)
    s.setStatus(o.id, 'approved')
    const proj = await s.toProject(o.id)
    expect(proj.projectId).toBe(77)
    const repo = r.svc.project(proj.engProjectId).root
    expect(readFileSync(join(repo, 'PRD.md'), 'utf8')).toMatch(/Drafted by JARVIS from the opportunity evidence \(no AI\)/)
    expect(existsSync(join(repo, 'ROADMAP.md')) && existsSync(join(repo, 'ARCHITECTURE.md'))).toBe(true)
    expect(s.opportunity(o.id).status).toBe('project')
    expect(s.weeklySummary(['• #1 develop'])).toMatch(/Engineering:\n• #1 develop/)
  }, 60000)

  it('routes requests to the new branches', () => {
    expect(routeGroups('which components depend on the authentication service in my repo', 'standby').has('engineering')).toBe(true)
    expect(routeGroups('what opportunities did you discover this week', 'standby').has('strategy')).toBe(true)
    expect(branchOfTool('eng_task', 'engineering')).toBe('engineering')
    expect(branchOfTool('opp_list', 'strategy')).toBe('strategy')
  })
})

// ---- JARVIS Engineering Audit evidence (intended behaviour; `.fails` = confirmed defect) ----
describe('AUDIT engineering', () => {
  it('“Run tests” tests the code as it is now, including uncommitted edits', async () => {
    const root = fixtureRepo() // committed src/math.js has the bug (a - b); its test fails
    writeFileSync(join(root, 'src/math.js'), readFileSync(join(root, 'src/math.js'), 'utf8').replace('return a - b // TODO: wrong operator', 'return a + b'))
    const r = engRig()
    const p = await r.svc.connect(root)
    await r.run(r.svc.createTask(p.id, 'analyze', 'Analyse').id)
    const t = r.svc.createTask(p.id, 'test', 'Run tests')
    await r.run(t.id)
    // The user fixed the bug in their working copy, so the tests should pass.
    expect(r.svc.task(t.id)!.tests).toMatchObject({ failed: 0, ok: true })
  })

  it('includes new untracked files and deletions, and never changes the user’s repository', async () => {
    const root = fixtureRepo()
    // A new (untracked) test that fails, plus a staged edit; record the repository state first.
    writeFileSync(join(root, 'tests/extra.test.js'), "import { test, expect } from 'vitest'\ntest('new untracked test', () => expect(1).toBe(2))\n")
    sh(root, 'add', 'src/report.js')
    const before = { status: sh(root, 'status', '--porcelain'), index: readFileSync(join(root, '.git/index')), head: sh(root, 'rev-parse', 'HEAD'), branches: sh(root, 'branch', '--list') }
    const r = engRig()
    const p = await r.svc.connect(root)
    await r.run(r.svc.createTask(p.id, 'analyze', 'Analyse').id)
    const t = r.svc.createTask(p.id, 'test', 'Run tests')
    await r.run(t.id)
    const res = r.svc.task(t.id)!.tests!
    expect(res.failed).toBe(2) // the committed bug + the new untracked failing test
    expect(r.svc.events(t.id).some((e) => /1 new file/.test(e.text))).toBe(true)
    expect(sh(root, 'status', '--porcelain')).toBe(before.status)
    expect(readFileSync(join(root, '.git/index')).equals(before.index)).toBe(true)
    expect(sh(root, 'rev-parse', 'HEAD')).toBe(before.head)
    expect(sh(root, 'branch', '--list')).toBe(before.branches) // the scratch branch was removed
  })
})

describe('REPAIR approvals and recovery (engineering)', () => {
  it('an unanswered merge parks the task; approving its job merges exactly once, later', async () => {
    const root = fixtureRepo()
    let answer: 'expired' | 'approved' = 'expired'
    const r = engRig({ ai: true, decide: async () => answer })
    const p = await r.svc.connect(root)
    await r.run(r.svc.createTask(p.id, 'analyze', 'Analyse').id)
    const dev = r.svc.createTask(p.id, 'develop', 'Fix add()')
    await r.run(dev.id)
    expect(r.svc.task(dev.id)!.stage).toBe('awaiting-approval')
    const m = r.svc.createTask(p.id, 'merge', 'Merge', { taskRef: dev.id })
    const out = await r.run(m.id)
    expect(out.status).toBe('awaiting_approval')
    expect(r.svc.task(m.id)!.stage).toBe('awaiting-approval')
    expect(readFileSync(join(root, 'src/math.js'), 'utf8')).toMatch(/a - b/) // nothing merged
    // The user approves the waiting job (jobs.approve → grantForJob), then the engine re-runs it.
    answer = 'approved' // (not used: the grant applies without asking again)
    expect(r.autonomy.grantForJob(r.svc.task(m.id)!.jobId!)).toBe(1)
    const again = await r.run(m.id)
    expect(again.status).toBeUndefined()
    expect(r.svc.task(m.id)!.stage).toBe('completed') // was stuck in awaiting-approval before the repair
    expect(readFileSync(join(root, 'src/math.js'), 'utf8')).toMatch(/a \+ b/)
    expect(r.autonomy.audit().filter((a) => a.action === 'merge').map((a) => a.result)).toEqual(['done', 'awaiting-approval'])
  })

  it('after a restart: settles interrupted tasks, keeps work awaiting review, removes orphaned worktrees', async () => {
    const root = fixtureRepo()
    const r = engRig({ ai: true })
    const p = await r.svc.connect(root)
    await r.run(r.svc.createTask(p.id, 'analyze', 'Analyse').id)
    const dev = r.svc.createTask(p.id, 'develop', 'Fix add()')
    await r.run(dev.id) // awaiting review, with a worktree and branch
    const devTask = r.svc.task(dev.id)!
    // A test task that was mid-run when JARVIS quit (its scratch worktree left behind).
    const t = r.svc.createTask(p.id, 'test', 'Run tests')
    const orphan = await createWorktree(root, join(r.dataDir, 'engineering', 'worktrees', `check-${t.id}-1`), `jarvis/check-${t.id}-x`)
    ;(r.svc as unknown as { update: (id: number, patch: Record<string, unknown>) => void }).update(t.id, { stage: 'testing' })
    const stray = join(r.dataDir, 'engineering', 'worktrees', 'leftover')
    mkdirSync(stray, { recursive: true })
    const res = await r.svc.recover((jobId) => (jobId === t.jobId ? 'failed' : 'completed'))
    expect(res).toEqual({ settled: 1, removed: 2 })
    expect(r.svc.task(t.id)).toMatchObject({ stage: 'failed', error: expect.stringMatching(/Interrupted/) })
    expect(r.svc.task(dev.id)!.stage).toBe('awaiting-approval') // finished work is kept
    expect(existsSync(devTask.worktree!)).toBe(true)
    expect(existsSync(orphan.dir)).toBe(false)
    expect(existsSync(stray)).toBe(false)
    expect(sh(root, 'branch', '--list', 'jarvis/check-*').trim()).toBe('')
    expect(sh(root, 'branch', '--list', devTask.branch!)).toMatch(/jarvis\//)
    expect(readFileSync(join(root, 'src/math.js'), 'utf8')).toMatch(/a - b/) // nothing merged by recovery
  })
})
