// Tests and project-wide diagnostics. Both run the project's own tools (its test framework, its TypeScript
// compiler, ruff/pyflakes, cargo) inside the macOS sandbox: they can write only inside the project, temp
// folders and tool caches, and have no network access. Counts are read from real output, never assumed.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isTestFile } from '@shared/engineering/parse'
import { parseTestOutput } from '@shared/engineering/review'
import type { DevProblem, TestTarget } from '@shared/devcentre'
import { sandboxProfile } from '../engineering/workspace'
import { devEnv, which } from './env'
import { allFiles } from './files'

export interface RunOut {
  code: number | null
  output: string
  ms: number
  timedOut: boolean
}

const CACHE_DIRS = ['Library/Caches', '.cache', '.npm', '.cargo/registry', '.cargo/git', 'go/pkg', '.rustup', '.pyenv', '.swiftpm'].map((d) => join(homedir(), d))
const esc = (p: string) => p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const running = new Map<string, AbortController>()

/** Run a project tool in the sandbox (writes: project, temp, tool caches; no network). */
export function runTool(root: string, argv: string[], o: { onLine?: (l: string) => void; timeoutMs?: number; key?: string } = {}): Promise<RunOut> {
  const profile = `${sandboxProfile(root)}\n${CACHE_DIRS.map((d) => `(allow file-write* (subpath "${esc(d)}"))`).join('\n')}`
  const t0 = Date.now()
  const ac = new AbortController()
  if (o.key) {
    running.get(o.key)?.abort()
    running.set(o.key, ac)
  }
  return new Promise((ok) => {
    const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, ...argv], { cwd: root, env: devEnv({ CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' }), detached: true })
    let out = ''
    let partial = ''
    let timedOut = false
    const feed = (b: Buffer) => {
      const s = b.toString().replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
      out = (out + s).slice(-600_000)
      const lines = (partial + s).split('\n')
      partial = lines.pop() ?? ''
      for (const l of lines) o.onLine?.(l)
    }
    child.stdout.on('data', feed)
    child.stderr.on('data', feed)
    const kill = () => {
      try {
        process.kill(-child.pid!, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
    }
    const timer = setTimeout(() => ((timedOut = true), kill()), o.timeoutMs ?? 15 * 60_000)
    ac.signal.addEventListener('abort', kill, { once: true })
    const end = (code: number | null, extra = '') => {
      clearTimeout(timer)
      if (o.key && running.get(o.key) === ac) running.delete(o.key)
      if (partial) o.onLine?.(partial)
      ok({ code, output: out + extra, ms: Date.now() - t0, timedOut })
    }
    child.on('close', (code) => end(code))
    child.on('error', (e) => end(-1, `\n${e.message}`))
  })
}
export const cancelTool = (key: string) => running.get(key)?.abort()
export const runningTools = () => [...running.keys()]

const pkg = (root: string): { scripts?: Record<string, string>; devDependencies?: Record<string, string>; dependencies?: Record<string, string> } | null => {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}
const localBin = (root: string, name: string) => (existsSync(join(root, 'node_modules/.bin', name)) ? join(root, 'node_modules/.bin', name) : null)

/** The project's test framework and how to run all of it, a file, or one named test. */
export async function testTarget(root: string): Promise<TestTarget | null> {
  const p = pkg(root)
  const deps = { ...p?.dependencies, ...p?.devDependencies }
  const files = (await allFiles(root)).filter(isTestFile)
  if (deps.vitest && localBin(root, 'vitest')) return { runner: 'vitest', files, command: [localBin(root, 'vitest')!, 'run'] }
  if (deps.jest && localBin(root, 'jest')) return { runner: 'jest', files, command: [localBin(root, 'jest')!] }
  if (deps.mocha && localBin(root, 'mocha')) return { runner: 'mocha', files, command: [localBin(root, 'mocha')!] }
  if (existsSync(join(root, 'pytest.ini')) || /\[tool\.pytest/.test(safeRead(join(root, 'pyproject.toml'))) || files.some((f) => f.endsWith('.py'))) {
    const py = which('python3') ?? 'python3'
    return { runner: 'pytest', files: files.filter((f) => f.endsWith('.py')), command: [py, '-m', 'pytest', '-q'] }
  }
  if (existsSync(join(root, 'go.mod')) && which('go')) return { runner: 'go', files, command: [which('go')!, 'test'] }
  if (existsSync(join(root, 'Cargo.toml')) && which('cargo')) return { runner: 'cargo', files, command: [which('cargo')!, 'test'] }
  if (existsSync(join(root, 'Package.swift'))) return { runner: 'swift', files, command: ['/usr/bin/swift', 'test'] }
  if (p?.scripts?.test && !/no test specified/.test(p.scripts.test)) return { runner: 'npm', files, command: [which('npm') ?? 'npm', 'test', '--'] }
  return null
}
const safeRead = (p: string) => {
  try {
    return readFileSync(p, 'utf8')
  } catch {
    return ''
  }
}

/** argv for running all tests, one file, or one named test in a file. */
export function testArgv(t: TestTarget, file?: string, name?: string): string[] {
  const a = [...t.command]
  if (t.runner === 'go') return [...a, file ? `./${file.split('/').slice(0, -1).join('/') || '.'}` : './...', ...(name ? ['-run', name] : [])]
  if (t.runner === 'cargo') return [...a, ...(name ? [name] : [])]
  if (t.runner === 'swift') return [...a, ...(name ? ['--filter', name] : [])]
  if (t.runner === 'pytest') return [...a, file ? (name ? `${file}::${name}` : file) : '']
  if (file) a.push(file)
  if (name) a.push(t.runner === 'mocha' ? '--grep' : '-t', name)
  return a.filter(Boolean)
}

export function parseTests(runner: string, output: string, code: number | null) {
  const s = parseTestOutput(output, code)
  return { ...s, runner: s.runner || runner }
}

// ---------------------------------------------------------------- project-wide diagnostics
export interface DiagTool {
  id: string
  label: string
  argv: string[]
  parse: (out: string, root: string) => DevProblem[]
}

const TSC_LINE = /^(.+?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.+)$/
function parseTsc(out: string, root: string): DevProblem[] {
  const probs: DevProblem[] = []
  let last: DevProblem | null = null
  for (const l of out.split('\n')) {
    const m = l.match(TSC_LINE)
    if (m) {
      last = { path: m[1].replace(root + '/', ''), line: +m[2], col: +m[3], severity: m[4] as 'error' | 'warning', code: m[5], message: m[6], source: 'tsc' }
      probs.push(last)
    } else if (last && /^\s{2,}\S/.test(l)) last.message += `\n${l.trim()}`
    else last = null
  }
  return probs
}

/** The project's own checkers that JARVIS can run. */
export function diagTools(root: string): DiagTool[] {
  const tools: DiagTool[] = []
  const p = pkg(root)
  const tsc = localBin(root, 'tsc')
  const npm = which('npm')
  if (p?.scripts?.typecheck && npm) tools.push({ id: 'typecheck', label: 'npm run typecheck', argv: [npm, 'run', '-s', 'typecheck'], parse: parseTsc })
  else if (tsc && existsSync(join(root, 'tsconfig.json'))) tools.push({ id: 'tsc', label: 'TypeScript (tsc --noEmit)', argv: [tsc, '--noEmit', '--pretty', 'false', '-p', 'tsconfig.json'], parse: parseTsc })
  const eslint = localBin(root, 'eslint')
  if (eslint && ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json'].some((f) => existsSync(join(root, f))))
    tools.push({
      id: 'eslint',
      label: 'ESLint',
      argv: [eslint, '.', '-f', 'json', '--no-color'],
      parse: (out, r) => {
        try {
          const json = JSON.parse(out.slice(out.indexOf('['), out.lastIndexOf(']') + 1)) as { filePath: string; messages: { line?: number; column?: number; severity: number; message: string; ruleId?: string }[] }[]
          return json.flatMap((f) => f.messages.map((m) => ({ path: f.filePath.replace(r + '/', ''), line: m.line ?? 1, col: m.column ?? 1, severity: m.severity === 2 ? ('error' as const) : ('warning' as const), message: m.message, source: 'eslint', code: m.ruleId ?? undefined })))
        } catch {
          return []
        }
      }
    })
  const ruff = which('ruff')
  const hasPy = existsSync(join(root, 'pyproject.toml')) || existsSync(join(root, 'requirements.txt')) || existsSync(join(root, 'setup.py'))
  if (hasPy && ruff)
    tools.push({
      id: 'ruff',
      label: 'Ruff',
      argv: [ruff, 'check', '--output-format', 'json', '.'],
      parse: (out, r) => {
        try {
          return (JSON.parse(out) as { filename: string; location: { row: number; column: number }; message: string; code: string }[]).map((x) => ({ path: x.filename.replace(r + '/', ''), line: x.location.row, col: x.location.column, severity: 'warning' as const, message: x.message, source: 'ruff', code: x.code }))
        } catch {
          return []
        }
      }
    })
  if (existsSync(join(root, 'Cargo.toml')) && which('cargo'))
    tools.push({
      id: 'cargo',
      label: 'cargo check',
      argv: [which('cargo')!, 'check', '--message-format', 'short'],
      parse: (out) =>
        out
          .split('\n')
          .map((l) => l.match(/^(.+?):(\d+):(\d+): (error|warning)(?:\[(\w+)\])?: (.+)$/))
          .filter((m): m is RegExpMatchArray => !!m)
          .map((m) => ({ path: m[1], line: +m[2], col: +m[3], severity: m[4] as 'error' | 'warning', code: m[5], message: m[6], source: 'cargo' }))
    })
  return tools
}
