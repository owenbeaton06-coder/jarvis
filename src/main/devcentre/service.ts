// JARVIS DEVELOPMENT CENTRE — the service behind the IDE: projects you opened, files, terminals, git,
// Claude Code agents, the engineering workflow, language servers, diagnostics, tests, the debugger,
// project intelligence (reusing Software Engineering's incremental knowledge graph) and performance.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import { AGENT_ROLES, type AgentMode, type AgentRole, type AgentSession, type DevEvent, type DevPerf, type DevProblem, type DevProject, type DevTask, type DevTaskStage, type TestRun } from '@shared/devcentre'
import type { EngineeringService } from '../engineering/service'
import { ClaudeAgents } from './claude'
import { Debugger } from './debug'
import * as files from './files'
import * as G from './git'
import { LanguageServers } from './lsp'
import { Terminals } from './terminal'
import { cancelTool, diagTools, parseTests, runTool, runningTools, testArgv, testTarget } from './tooling'

export interface DevCentreDeps {
  db: Database.Database
  dataDir: string
  emit: (e: DevEvent) => void
  log: (m: string, e?: unknown) => void
  engineering: () => EngineeringService
  trashItem: (abs: string) => Promise<void>
  pickFolder: (title: string) => Promise<string | null>
  reveal: (abs: string) => void
  remember: (text: string) => Promise<void>
  appMetrics: () => { pid: number; type: string; cpu: number; memoryKb: number }[]
  /** Activity log (Transparency): what the agents did. */
  note: (summary: string, detail: string) => void
}

const now = () => new Date().toISOString()
const ROLES = AGENT_ROLES.map((r) => r.id) as [AgentRole, ...AgentRole[]]
const MODE = z.enum(['read-only', 'approval', 'autonomous'])
const str = (max = 4000) => z.string().max(max)
const rel = z.string().max(4000)

type TaskRow = { id: number; root: string; objective: string; mode: string; stage: string; resume_stage: string | null; plan: string | null; report: string | null; review: string | null; files: string; diagnostics: string | null; tests: string | null; error: string | null; cost_usd: number; created_at: string; updated_at: string }

export class DevCentre {
  readonly terminals: Terminals
  readonly agents: ClaudeAgents
  readonly lsp: LanguageServers
  readonly debug: Debugger
  private projectsFile: string
  private reindex = new Map<string, NodeJS.Timeout>()
  private lastCpu = new Map<number, number>()

  constructor(private d: DevCentreDeps) {
    this.projectsFile = join(d.dataDir, 'devcentre', 'projects.json')
    this.terminals = new Terminals(d.emit)
    this.lsp = new LanguageServers(d.emit)
    this.debug = new Debugger(d.emit)
    this.agents = new ClaudeAgents({ emit: d.emit, dataDir: d.dataDir, brief: (r) => this.brief(r), log: d.log, onTurnEnd: (s) => this.turnEnded(s) })
    // Tasks that were mid-way when JARVIS quit can't continue on their own.
    d.db.prepare("UPDATE dev_tasks SET stage = 'paused', resume_stage = stage, updated_at = ? WHERE stage IN ('planning','implementing','checking','testing','reviewing')").run(now())
  }

  stop(): void {
    this.terminals.closeAll()
    this.agents.stopAll()
    this.debug.stopAll()
    void this.lsp.stopRoot()
    for (const t of this.reindex.values()) clearTimeout(t)
  }

  // ======================================================== projects (explicit access)
  private saved(): DevProject[] {
    try {
      return (JSON.parse(readFileSync(this.projectsFile, 'utf8')) as DevProject[]).filter((p) => existsSync(p.root))
    } catch {
      return []
    }
  }
  private store(ps: DevProject[]): void {
    mkdirSync(dirname(this.projectsFile), { recursive: true })
    writeFileSync(this.projectsFile, JSON.stringify(ps.slice(0, 40)))
  }
  projects(): DevProject[] {
    const eng = this.d.engineering().projects()
    return this.saved().map((p) => ({ ...p, engId: eng.find((e) => e.root === p.root)?.id ?? null }))
  }
  /** Is this a project you opened? Every file/terminal/git/agent call checks. */
  root(r: string): string {
    const real = (() => {
      try {
        return realpathSync(r)
      } catch {
        throw new Error('That project folder no longer exists.')
      }
    })()
    if (!this.saved().some((p) => p.root === real)) throw new Error('Open that folder in the Development Centre first.')
    return real
  }
  async open(path?: string | null): Promise<DevProject | null> {
    const chosen = path ?? (await this.d.pickFolder('Open a project folder'))
    if (!chosen) return null
    const real = realpathSync(chosen)
    if (!statSync(real).isDirectory()) throw new Error('That is not a folder.')
    if (real === homedir() || real === '/' || real.split('/').length < 3) throw new Error('Choose a project folder, not your whole home folder or disk.')
    const git = await G.isRepo(real)
    const ps = this.saved().filter((p) => p.root !== real)
    const p: DevProject = { root: real, name: basename(real), git, engId: null, openedAt: now() }
    this.store([p, ...ps])
    // Connect git repositories to the knowledge graph (indexing runs once, then incrementally).
    if (git) {
      const E = this.d.engineering()
      if (!E.projects().some((e) => e.root === real)) {
        const ep = await E.connect(real).catch(() => null)
        if (ep) E.createTask(ep.id, 'analyze', `Analyse ${ep.name}`)
      }
    }
    return this.projects().find((x) => x.root === real) ?? p
  }
  forget(root: string): void {
    this.store(this.saved().filter((p) => p.root !== root))
    void this.lsp.stopRoot(root)
  }
  async createProject(name: string, parent?: string | null): Promise<DevProject | null> {
    if (!/^[\w][\w .-]{0,79}$/.test(name)) throw new Error('Use letters, numbers, spaces, dots, dashes or underscores for the name.')
    const base = parent ?? (await this.d.pickFolder('Where should the new project go?'))
    if (!base) return null
    const dir = join(realpathSync(base), name)
    if (existsSync(dir)) throw new Error(`${dir} already exists.`)
    mkdirSync(dir)
    writeFileSync(join(dir, 'README.md'), `# ${name}\n`, { flag: 'wx' })
    await new Promise<void>((ok, fail) => execFile('git', ['init', '-q', dir], (e) => (e ? fail(e) : ok())))
    return this.open(dir)
  }
  async clone(url: string, parent?: string | null): Promise<DevProject | null> {
    if (!/^(https:\/\/|git@|ssh:\/\/)[\w.@:/~-]+?(\.git)?\/?$/.test(url)) throw new Error('Paste an https:// or git@ repository address.')
    const base = parent ?? (await this.d.pickFolder('Where should the repository be cloned?'))
    if (!base) return null
    const name = url.replace(/\/$/, '').split(/[/:]/).pop()!.replace(/\.git$/, '')
    const dir = join(realpathSync(base), name)
    if (existsSync(dir)) throw new Error(`${dir} already exists.`)
    await G.git(realpathSync(base), ['clone', '--', url, dir], { network: true, timeoutMs: 15 * 60_000 })
    return this.open(dir)
  }

  // ======================================================== intelligence
  private eng(root: string) {
    const E = this.d.engineering()
    const p = E.projects().find((e) => e.root === root)
    return { E, p }
  }
  /** A compact project brief for agents (~300–600 tokens; nothing sensitive: names, structure, scripts). */
  brief(root: string): string {
    const { p } = this.eng(root)
    const s = p?.summary
    if (!s) return ''
    const scripts = Object.entries(s.scripts).slice(0, 12).map(([k, v]) => `${k}: ${v}`.slice(0, 120))
    return [
      `Project: ${p!.name} — ${s.files} files, ${s.lines} lines; languages: ${s.languages.slice(0, 5).map((l) => l.lang).join(', ')}.`,
      s.frameworks.length ? `Frameworks: ${s.frameworks.join(', ')}.` : '',
      s.entryPoints.length ? `Entry points: ${s.entryPoints.slice(0, 8).join(', ')}.` : '',
      s.testRunner ? `Tests: ${s.testRunner}.` : '',
      scripts.length ? `Scripts:\n${scripts.map((x) => `  ${x}`).join('\n')}` : '',
      s.modules.length ? `Main modules: ${s.modules.slice(0, 15).map((m) => `${m.dir} (${m.files})`).join(', ')}.` : '',
      s.weaknesses.length ? `Known weaknesses: ${s.weaknesses.slice(0, 5).join('; ')}.` : ''
    ]
      .filter(Boolean)
      .join('\n')
  }
  intel(root: string) {
    const { E, p } = this.eng(root)
    const running = p ? E.tasks(p.id, 20).find((t) => t.kind === 'analyze' && !['completed', 'failed', 'cancelled'].includes(t.stage)) : null
    return { engId: p?.id ?? null, name: p?.name ?? basename(root), summary: p?.summary ?? null, analyzedAt: p?.analyzedAt ?? null, indexing: !!running, git: !!p }
  }
  async index(root: string): Promise<void> {
    const { E, p } = this.eng(root)
    const ep = p ?? (await E.connect(root))
    E.createTask(ep.id, 'analyze', `Analyse ${ep.name}`)
  }
  /** After saves: one incremental re-index (only changed files are parsed) 60 s after the last change. */
  private touched(root: string): void {
    clearTimeout(this.reindex.get(root))
    this.reindex.set(
      root,
      setTimeout(() => {
        this.reindex.delete(root)
        const { E, p } = this.eng(root)
        if (p?.summary && !E.tasks(p.id, 10).some((t) => t.kind === 'analyze' && !['completed', 'failed', 'cancelled'].includes(t.stage))) E.createTask(p.id, 'analyze', `Update ${p.name} index`, {}, 'system')
      }, 60_000)
    )
  }

  // ======================================================== workflow (architect → engineer → checks → tests → review → report)
  private task(id: number): DevTask {
    const r = this.d.db.prepare('SELECT * FROM dev_tasks WHERE id = ?').get(id) as TaskRow | undefined
    if (!r) throw new Error('That task no longer exists.')
    return toTask(r)
  }
  tasks(root: string): DevTask[] {
    return (this.d.db.prepare('SELECT * FROM dev_tasks WHERE root = ? ORDER BY id DESC LIMIT 50').all(root) as TaskRow[]).map(toTask)
  }
  private set(id: number, patch: Partial<Record<keyof TaskRow, unknown>>): DevTask {
    const keys = Object.keys(patch)
    this.d.db.prepare(`UPDATE dev_tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => (patch as Record<string, unknown>)[k] as never), now(), id)
    const t = this.task(id)
    this.d.emit({ kind: 'task', task: t })
    return t
  }
  createTask(root: string, objective: string, mode: AgentMode): DevTask {
    if (mode === 'read-only') throw new Error('A task that changes code needs approval or autonomous mode.')
    const id = Number(this.d.db.prepare("INSERT INTO dev_tasks (root, objective, mode, stage, created_at, updated_at) VALUES (?, ?, ?, 'planning', ?, ?)").run(root, objective, mode, now(), now()).lastInsertRowid)
    void this.plan(id)
    return this.task(id)
  }
  private key = (id: number, stage: string) => `task:${id}:${stage}`
  private async plan(id: number): Promise<void> {
    const t = this.task(id)
    try {
      const plan = await this.agents.send(this.key(id, 'plan'), t.root, 'architect', 'read-only', `Plan this change. Read the relevant code first, then reply with ONLY the plan (numbered steps; files to change or create; risks; how to verify).\n\nObjective: ${t.objective}`, { display: t.objective })
      if (this.task(id).stage !== 'planning') return
      this.set(id, { stage: 'awaiting-plan-approval', plan: plan || '(The architect returned no plan.)' })
    } catch (e) {
      if (['cancelled', 'paused'].includes(this.task(id).stage)) return
      this.set(id, { stage: 'failed', error: (e as Error).message })
    }
  }
  /** You approved the plan (optionally edited): implement, then check, test and review. */
  async approve(id: number, plan?: string): Promise<void> {
    const t = this.task(id)
    if (t.stage !== 'awaiting-plan-approval') throw new Error('That task is not waiting for plan approval.')
    this.set(id, { stage: 'implementing', plan: plan ?? t.plan })
    void this.carryOn(id, 'implementing')
  }
  private async carryOn(id: number, from: DevTaskStage): Promise<void> {
    const order: DevTaskStage[] = ['implementing', 'checking', 'testing', 'reviewing', 'completed']
    try {
      for (const stage of order.slice(order.indexOf(from))) {
        const t = this.task(id)
        if (t.stage === 'cancelled' || t.stage === 'paused') return
        this.set(id, { stage })
        if (stage === 'implementing') {
          const s0 = this.agents.get(this.key(id, 'impl'))
          const prompt = s0?.sessionId ? 'Continue implementing the approved plan from where you stopped.' : `Implement this approved plan. Make the changes, keep to the project's conventions, and finish with a short summary of what you changed.\n\nObjective: ${t.objective}\n\nApproved plan:\n${t.plan}`
          await this.agents.send(this.key(id, 'impl'), t.root, 'engineer', t.mode, prompt, { display: s0?.sessionId ? 'Continue' : `Implement: ${t.objective}` })
          const s = this.agents.get(this.key(id, 'impl'))
          this.set(id, { files: JSON.stringify(s?.filesChanged ?? []), cost_usd: (s?.costUsd ?? 0) + (this.agents.get(this.key(id, 'plan'))?.costUsd ?? 0) })
        } else if (stage === 'checking') {
          const tools = diagTools(t.root).filter((x) => x.id !== 'eslint')
          let errors = 0
          let warnings = 0
          for (const tool of tools) {
            const r = await runTool(t.root, tool.argv, { key: `task:${id}`, timeoutMs: 5 * 60_000 })
            const ps = tool.parse(r.output, t.root)
            errors += ps.filter((p) => p.severity === 'error').length
            warnings += ps.filter((p) => p.severity === 'warning').length
          }
          this.set(id, { diagnostics: tools.length ? JSON.stringify({ errors, warnings }) : null })
        } else if (stage === 'testing') {
          const target = await testTarget(t.root)
          if (target) {
            const r = await this.runTests(t.root, undefined, undefined, `task:${id}`)
            this.set(id, { tests: JSON.stringify({ passed: r.passed, failed: r.failed, skipped: r.skipped, ok: r.ok }) })
          }
        } else if (stage === 'reviewing') {
          const fs = this.task(id).files
          if (fs.length) {
            const review = await this.agents.send(this.key(id, 'review'), t.root, 'reviewer', 'read-only', `Review the uncommitted changes made for this objective (run git diff; files: ${fs.join(', ')}). Report problems by severity with file:line, then a one-line verdict.\n\nObjective: ${t.objective}`, { display: `Review: ${t.objective}` })
            this.set(id, { review })
          }
        } else if (stage === 'completed') {
          const done = this.task(id)
          const cost = ['plan', 'impl', 'review'].reduce((a, k) => a + (this.agents.get(this.key(id, k))?.costUsd ?? 0), 0)
          const report = [
            `# ${done.objective}`,
            `**Files changed (${done.files.length}):** ${done.files.join(', ') || 'none'}`,
            done.diagnostics ? `**Diagnostics:** ${done.diagnostics.errors} error(s), ${done.diagnostics.warnings} warning(s)` : '**Diagnostics:** no type checker or linter configured',
            done.tests ? `**Tests:** ${done.tests.passed} passed, ${done.tests.failed} failed, ${done.tests.skipped} skipped${done.tests.ok ? '' : ' — needs attention'}` : '**Tests:** no test framework detected',
            done.review ? `**Code review:**\n${done.review}` : '',
            `**Plan followed:**\n${done.plan ?? ''}`,
            'The changes are uncommitted in your working copy — review them in Git, then commit.'
          ]
            .filter(Boolean)
            .join('\n\n')
          this.set(id, { report, cost_usd: cost })
          this.d.note(`Development task completed: ${done.objective.slice(0, 80)}`, `${basename(done.root)} — ${done.files.length} file(s) changed`)
          void this.d.remember(`In the ${basename(done.root)} project, JARVIS's engineering agents completed: ${done.objective.slice(0, 200)} (${done.files.length} file(s) changed${done.tests ? `; tests ${done.tests.ok ? 'passing' : 'failing'}` : ''}).`).catch(() => undefined)
        }
      }
    } catch (e) {
      if (['cancelled', 'paused'].includes(this.task(id).stage)) return
      this.set(id, { stage: 'failed', error: (e as Error).message })
    }
  }
  async pause(id: number): Promise<void> {
    const t = this.task(id)
    if (!['planning', 'implementing', 'checking', 'testing', 'reviewing'].includes(t.stage)) throw new Error('Only a running task can be paused.')
    this.set(id, { stage: 'paused', resume_stage: t.stage })
    for (const k of ['plan', 'impl', 'review']) await this.agents.interrupt(this.key(id, k))
    cancelTool(`task:${id}`)
  }
  resume(id: number): void {
    const r = this.d.db.prepare('SELECT resume_stage FROM dev_tasks WHERE id = ?').get(id) as { resume_stage: string | null } | undefined
    const t = this.task(id)
    if (t.stage !== 'paused') throw new Error('That task is not paused.')
    const from = (r?.resume_stage ?? 'implementing') as DevTaskStage
    if (from === 'planning') {
      this.set(id, { stage: 'planning' })
      void this.plan(id)
    } else void this.carryOn(id, from)
  }
  cancel(id: number): void {
    this.set(id, { stage: 'cancelled' })
    for (const k of ['plan', 'impl', 'review']) this.agents.stop(this.key(id, k))
    cancelTool(`task:${id}`)
  }

  private turnEnded(s: AgentSession): void {
    for (const f of s.filesChanged) this.d.emit({ kind: 'fs-changed', root: s.root, paths: [f] })
    if (s.filesChanged.length) this.touched(s.root)
  }

  // ======================================================== tests
  async runTests(root: string, file?: string, name?: string, key = `tests:${root}`): Promise<TestRun> {
    const t = await testTarget(root)
    if (!t) throw new Error('No test framework was found in this project.')
    const argv = testArgv(t, file, name)
    this.d.emit({ kind: 'test-output', root, line: `$ ${argv.map((a) => a.replace(root + '/', '')).join(' ')}` })
    const r = await runTool(root, argv, { key, onLine: (line) => this.d.emit({ kind: 'test-output', root, line }) })
    const s = parseTests(t.runner, r.output, r.code)
    const target = name ? `${file ?? ''} › ${name}` : (file ?? 'All tests')
    const ok = r.code === 0 && s.failed === 0 && !r.timedOut
    const id = Number(this.d.db.prepare('INSERT INTO dev_test_runs (root, target, runner, passed, failed, skipped, ok, failures, ms, output, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(root, target, t.runner, s.passed, s.failed, s.skipped, ok ? 1 : 0, JSON.stringify(s.failures.slice(0, 50)), r.ms, r.output.slice(-200_000), now()).lastInsertRowid)
    this.d.db.prepare('DELETE FROM dev_test_runs WHERE root = ? AND id NOT IN (SELECT id FROM dev_test_runs WHERE root = ? ORDER BY id DESC LIMIT 100)').run(root, root)
    return { id, root, target, runner: t.runner, passed: s.passed, failed: s.failed, skipped: s.skipped, ok, failures: s.failures, ms: r.ms, output: r.output.slice(-200_000), createdAt: now() }
  }
  testHistory(root: string): Omit<TestRun, 'output'>[] {
    return (this.d.db.prepare('SELECT id, root, target, runner, passed, failed, skipped, ok, failures, ms, created_at FROM dev_test_runs WHERE root = ? ORDER BY id DESC LIMIT 50').all(root) as Record<string, unknown>[]).map((r) => ({ id: r.id as number, root: r.root as string, target: r.target as string, runner: r.runner as string, passed: r.passed as number, failed: r.failed as number, skipped: r.skipped as number, ok: !!r.ok, failures: JSON.parse(r.failures as string), ms: r.ms as number, createdAt: r.created_at as string }))
  }
  testOutput(id: number): string {
    return (this.d.db.prepare('SELECT output FROM dev_test_runs WHERE id = ?').get(id) as { output: string } | undefined)?.output ?? ''
  }

  // ======================================================== diagnostics
  async diagnose(root: string, toolId: string): Promise<{ problems: DevProblem[]; ms: number; code: number | null }> {
    const tool = diagTools(root).find((t) => t.id === toolId)
    if (!tool) throw new Error('That checker is not available in this project.')
    this.d.emit({ kind: 'output', root, channel: tool.label, line: `$ ${tool.label}` })
    const r = await runTool(root, tool.argv, { key: `diag:${root}:${toolId}`, timeoutMs: 10 * 60_000, onLine: (line) => this.d.emit({ kind: 'output', root, channel: tool.label, line }) })
    const problems = tool.parse(r.output, root).filter((p) => !files.isSensitive(p.path))
    this.d.emit({ kind: 'output', root, channel: tool.label, line: `— ${problems.length} problem(s) in ${(r.ms / 1000).toFixed(1)} s (exit ${r.code})` })
    return { problems, ms: r.ms, code: r.code }
  }

  // ======================================================== performance
  async perf(): Promise<DevPerf> {
    const metrics = this.d.appMetrics()
    const ps = await new Promise<string>((ok) => execFile('/bin/ps', ['-axo', 'pid=,ppid=,pcpu=,rss=,comm='], { maxBuffer: 8 * 1024 * 1024 }, (_e, out) => ok(out ?? '')))
    const rows = ps
      .split('\n')
      .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map((m) => ({ pid: +m[1], ppid: +m[2], cpu: +m[3], rss: +m[4], comm: m[5] }))
    const kids = new Map<number, typeof rows>()
    for (const r of rows) kids.set(r.ppid, [...(kids.get(r.ppid) ?? []), r])
    const tree = (pid: number): typeof rows => (kids.get(pid) ?? []).flatMap((c) => [c, ...tree(c.pid)])
    const known = new Map<number, string>()
    for (const t of this.terminals.pids()) known.set(t.pid, `Terminal ${t.id}`)
    for (const l of this.lsp.pids()) known.set(l.pid, `Language server: ${l.name}`)
    for (const p of this.debug.pids()) known.set(p, 'Debugger')
    const electronPids = new Set(metrics.map((m) => m.pid))
    const processes: DevPerf['processes'] = []
    for (const r of tree(process.pid)) {
      if (electronPids.has(r.pid)) continue
      const kind = known.get(r.pid) ?? (/claude/i.test(r.comm) ? 'Claude Code agent' : /sandbox-exec|vitest|jest|pytest|tsc|eslint|node$/.test(r.comm) ? 'Tool / test run' : null)
      if (!kind) continue
      const sub = tree(r.pid)
      processes.push({ pid: r.pid, kind, name: r.comm.split('/').pop() ?? r.comm, cpu: Math.round((r.cpu + sub.reduce((a, x) => a + x.cpu, 0)) * 10) / 10, memoryMb: Math.round((r.rss + sub.reduce((a, x) => a + x.rss, 0)) / 1024) })
    }
    const top = processes.filter((p, i) => !processes.some((q, j) => j !== i && tree(q.pid).some((x) => x.pid === p.pid)))
    const projects = this.projects()
    const E = this.d.engineering()
    return {
      memoryMb: Math.round(metrics.reduce((a, m) => a + m.memoryKb, 0) / 1024),
      cpuPercent: Math.round(metrics.reduce((a, m) => a + m.cpu, 0) * 10) / 10,
      processes: top.sort((a, b) => b.memoryMb - a.memoryMb),
      terminals: this.terminals.count(),
      agents: this.agents.running(),
      languageServers: this.lsp.count(),
      debugSessions: this.debug.count(),
      indexing: projects.map((p) => {
        const ep = E.projects().find((e) => e.root === p.root)
        const busy = ep ? E.tasks(ep.id, 10).some((t) => t.kind === 'analyze' && !['completed', 'failed', 'cancelled'].includes(t.stage)) : false
        return { root: p.root, state: busy ? 'indexing' : ep?.summary ? 'ready' : 'idle', files: ep?.summary?.files ?? 0, at: ep?.analyzedAt ?? null }
      })
    }
  }

  // ======================================================== RPC handlers
  private h: ReturnType<DevCentre['makeHandlers']> | null = null
  handlers() {
    return (this.h ??= this.makeHandlers())
  }
  private makeHandlers() {
    const R = (r: unknown) => this.root(z.string().max(4000).parse(r))
    const n = (v: unknown) => z.number().int().nonnegative().parse(v)
    const paths = z.array(rel).max(5000)
    return {
      'dev.projects': () => this.projects(),
      'dev.open': (path?: string | null) => this.open(path ? z.string().max(4000).parse(path) : null),
      'dev.createProject': (name: string) => this.createProject(str(80).parse(name)),
      'dev.clone': (url: string) => this.clone(str(500).parse(url).trim()),
      'dev.forget': (root: string) => this.forget(R(root)),
      'dev.ls': (root: string, p?: string) => files.list(R(root), rel.parse(p ?? '')),
      'dev.read': (root: string, p: string) => files.read(R(root), rel.parse(p)),
      'dev.write': async (root: string, p: string, text: string, mtime: number | null, force?: boolean) => {
        const r = R(root)
        try {
          const res = await files.write(r, rel.parse(p), z.string().max(20_000_000).parse(text), mtime === null ? null : z.number().parse(mtime), !!force)
          this.touched(r)
          return { ok: true as const, mtime: res.mtime }
        } catch (e) {
          if (e instanceof files.FileConflict) return { ok: false as const, conflict: e.message }
          throw e
        }
      },
      'dev.newEntry': (root: string, p: string, kind: 'file' | 'folder') => files.create(R(root), rel.parse(p), z.enum(['file', 'folder']).parse(kind)),
      'dev.move': (root: string, from: string, to: string) => files.move(R(root), rel.parse(from), rel.parse(to)),
      'dev.trash': (root: string, p: string) => files.trash(R(root), rel.parse(p), this.d.trashItem),
      'dev.reveal': (root: string, p: string) => this.d.reveal(files.within(R(root), rel.parse(p))),
      'dev.search': (root: string, q: string, o?: { regex?: boolean; caseSensitive?: boolean; wholeWord?: boolean }) => files.search(R(root), str(1000).parse(q), z.object({ regex: z.boolean().optional(), caseSensitive: z.boolean().optional(), wholeWord: z.boolean().optional() }).parse(o ?? {})),
      'dev.files': (root: string) => files.allFiles(R(root)),

      'dev.term.create': (root: string, cols?: number, rows?: number, cwd?: string) => {
        const r = R(root)
        return this.terminals.create(r, cwd ? files.within(r, rel.parse(cwd)) : r, n(cols ?? 100), n(rows ?? 30))
      },
      'dev.term.write': (id: number, data: string) => this.terminals.write(n(id), z.string().max(1_000_000).parse(data)),
      'dev.term.resize': (id: number, cols: number, rows: number) => this.terminals.resize(n(id), n(cols), n(rows)),
      'dev.term.interrupt': (id: number) => this.terminals.interrupt(n(id)),
      'dev.term.close': (id: number) => this.terminals.close(n(id)),
      'dev.term.list': (root?: string) => this.terminals.list(root ? R(root) : undefined),
      'dev.term.snapshot': (id: number) => this.terminals.snapshot(n(id)),

      'dev.git.status': (root: string) => G.status(R(root)),
      'dev.git.stage': (root: string, ps: string[]) => G.stage(R(root), paths.parse(ps)).then(() => undefined),
      'dev.git.unstage': (root: string, ps: string[]) => G.unstage(R(root), paths.parse(ps)),
      'dev.git.discard': (root: string, ps: string[], confirmed: boolean) => {
        if (confirmed !== true) throw new Error('Discarding changes needs your confirmation.')
        return G.discard(R(root), paths.parse(ps), this.d.trashItem)
      },
      'dev.git.commit': (root: string, message: string, o?: { amend?: boolean; all?: boolean }) => G.commit(R(root), str(10000).parse(message), z.object({ amend: z.boolean().optional(), all: z.boolean().optional() }).parse(o ?? {})),
      'dev.git.branches': (root: string) => G.branches(R(root)),
      'dev.git.checkout': (root: string, name: string, create?: boolean) => G.checkout(R(root), str(200).parse(name), !!create),
      'dev.git.merge': (root: string, name: string) => G.merge(R(root), str(200).parse(name)),
      'dev.git.abortMerge': (root: string) => G.abortMerge(R(root)).then(() => undefined),
      'dev.git.log': (root: string, path?: string) => G.log(R(root), 150, path ? rel.parse(path) : undefined),
      'dev.git.show': (root: string, hash: string) => G.showCommit(R(root), str(64).parse(hash)),
      'dev.git.versions': (root: string, p: string, staged: boolean) => G.versions(R(root), rel.parse(p), !!staged),
      'dev.git.pull': (root: string) => G.pull(R(root)),
      'dev.git.fetch': (root: string) => G.fetch(R(root)),
      'dev.git.push': (root: string, confirmed: boolean) => {
        if (confirmed !== true) throw new Error('Pushing needs your explicit confirmation.')
        const r = R(root)
        this.d.note(`Pushed ${basename(r)} (you confirmed)`, r)
        return G.push(r)
      },
      'dev.git.review': (root: string) => G.review(R(root)),

      'dev.agent.install': (refresh?: boolean) => this.agents.install(!!refresh),
      'dev.agent.list': (root?: string) => this.agents.list(root ? R(root) : undefined).filter((s) => !s.key.startsWith('task:')),
      'dev.agent.get': (key: string) => this.agents.get(str(300).parse(key)),
      'dev.agent.send': (key: string, root: string, role: AgentRole, mode: AgentMode, prompt: string) => {
        const r = R(root)
        // Runs in the background: progress streams to the window as events.
        void this.agents.send(str(300).parse(key), r, z.enum(ROLES).parse(role), MODE.parse(mode), z.string().min(1).max(100_000).parse(prompt)).catch(() => undefined)
      },
      'dev.agent.answer': (key: string, itemId: string, allow: boolean) => this.agents.answer(str(300).parse(key), str(100).parse(itemId), !!allow),
      'dev.agent.interrupt': (key: string) => this.agents.interrupt(str(300).parse(key)),
      'dev.agent.stop': (key: string) => this.agents.stop(str(300).parse(key)),
      'dev.agent.reset': (key: string) => this.agents.reset(str(300).parse(key)),
      'dev.agent.setMode': (key: string, mode: AgentMode) => this.agents.setMode(str(300).parse(key), MODE.parse(mode)),

      'dev.task.list': (root: string) => this.tasks(R(root)),
      'dev.task.create': (root: string, objective: string, mode: AgentMode) => this.createTask(R(root), z.string().min(3).max(20_000).parse(objective), MODE.parse(mode)),
      'dev.task.approve': (id: number, plan?: string) => this.approve(n(id), plan ? z.string().max(100_000).parse(plan) : undefined),
      'dev.task.pause': (id: number) => this.pause(n(id)),
      'dev.task.resume': (id: number) => this.resume(n(id)),
      'dev.task.cancel': (id: number) => this.cancel(n(id)),
      'dev.task.session': (id: number, stage: 'plan' | 'impl' | 'review') => this.agents.get(this.key(n(id), z.enum(['plan', 'impl', 'review']).parse(stage))),

      'dev.lsp.servers': (root?: string) => this.lsp.info(root ? R(root) : undefined),
      'dev.lsp.open': (root: string, p: string, lang: string, text: string) => this.lsp.open(R(root), rel.parse(p), str(40).parse(lang), z.string().max(20_000_000).parse(text)),
      'dev.lsp.change': (root: string, p: string, lang: string, text: string) => this.lsp.change(R(root), rel.parse(p), str(40).parse(lang), z.string().max(20_000_000).parse(text)),
      'dev.lsp.saved': (root: string, p: string, lang: string) => this.lsp.saved(R(root), rel.parse(p), str(40).parse(lang)),
      'dev.lsp.close': (root: string, p: string, lang: string) => this.lsp.close(R(root), rel.parse(p), str(40).parse(lang)),
      'dev.lsp.request': (root: string, p: string, lang: string, method: string, params: Record<string, unknown>) => this.lsp.request(R(root), rel.parse(p), str(40).parse(lang), str(80).parse(method), z.record(z.string(), z.unknown()).parse(params ?? {})),

      'dev.diag.tools': (root: string) => diagTools(R(root)).map((t) => ({ id: t.id, label: t.label })),
      'dev.diag.run': (root: string, toolId: string) => this.diagnose(R(root), str(40).parse(toolId)),

      'dev.test.target': (root: string) => testTarget(R(root)),
      'dev.test.run': (root: string, file?: string, name?: string) => this.runTests(R(root), file ? rel.parse(file) : undefined, name ? str(500).parse(name) : undefined),
      'dev.test.cancel': (root: string) => cancelTool(`tests:${R(root)}`),
      'dev.test.history': (root: string) => this.testHistory(R(root)),
      'dev.test.output': (id: number) => this.testOutput(n(id)),

      'dev.debug.start': (root: string, program: string, args: string[], bps: Record<string, number[]>) => this.debug.start(R(root), rel.parse(program), z.array(str(2000)).max(100).parse(args ?? []), z.record(z.string(), z.array(z.number().int().positive()).max(500)).parse(bps ?? {})),
      'dev.debug.control': (id: number, action: 'continue' | 'pause' | 'stepOver' | 'stepInto' | 'stepOut') => this.debug.control(n(id), z.enum(['continue', 'pause', 'stepOver', 'stepInto', 'stepOut']).parse(action)),
      'dev.debug.breakpoints': (id: number, p: string, lines: number[]) => this.debug.setBreakpoints(n(id), rel.parse(p), z.array(z.number().int().positive()).max(500).parse(lines)),
      'dev.debug.variables': (id: number, ref: string) => this.debug.variables(n(id), str(200).parse(ref)),
      'dev.debug.scopes': (id: number, frameId: string) => this.debug.frameScopes(n(id), str(200).parse(frameId)),
      'dev.debug.evaluate': (id: number, expr: string, frameId?: string) => this.debug.evaluate(n(id), str(5000).parse(expr), frameId ? str(200).parse(frameId) : undefined),
      'dev.debug.stop': (id: number) => this.debug.stop(n(id)),

      'dev.intel': (root: string) => this.intel(R(root)),
      'dev.intel.index': (root: string) => this.index(R(root)),
      'dev.intel.ask': (root: string, q: string) => {
        const { E, p } = this.eng(R(root))
        if (!p) throw new Error('This project is not indexed yet (it must be a git repository).')
        return E.answer(p.id, str(1000).parse(q))
      },
      'dev.intel.impact': (root: string, ps: string[]) => {
        const { E, p } = this.eng(R(root))
        if (!p?.summary) throw new Error('This project is not indexed yet.')
        return E.impact(p.id, paths.parse(ps))
      },
      'dev.remember': (root: string, text: string) => this.d.remember(`${basename(R(root))} project: ${z.string().min(3).max(2000).parse(text)}`),
      'dev.perf': () => this.perf(),
      'dev.running': () => ({ tools: runningTools() })
    }
  }
}

function toTask(r: TaskRow): DevTask {
  return { id: r.id, root: r.root, objective: r.objective, mode: r.mode as AgentMode, stage: r.stage as DevTaskStage, plan: r.plan, report: r.report, review: r.review, files: JSON.parse(r.files), diagnostics: r.diagnostics ? JSON.parse(r.diagnostics) : null, tests: r.tests ? JSON.parse(r.tests) : null, error: r.error, costUsd: r.cost_usd, createdAt: r.created_at, updatedAt: r.updated_at }
}

export type DevHandlers = ReturnType<DevCentre['handlers']>
