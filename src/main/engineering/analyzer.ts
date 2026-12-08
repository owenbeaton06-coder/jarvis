// Repository Analyst: builds the repository knowledge graph — every file with its language, imports
// (resolved to repository files), importers, symbols, endpoints, tables, integrations and markers —
// and the architecture summary. Incremental: only files whose size or modification time changed are
// parsed again. Reads only; never runs code from the repository.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { bodyFingerprints, CODE_LANGS, endpointsOf, hashString, importsOf, integrationsOf, isTestFile, langOf, markersOf, resolveImport, resolvePython, symbolsOf, tablesOf, type Lang, type Marker, type Symbol } from '@shared/engineering/parse'
import type { CheckCommand, RepoSummary } from '@shared/engineering/types'

export interface FileRecord {
  path: string
  lang: Lang
  lines: number
  size: number
  mtime: number
  hash: string
  specs: string[]
  deps: string[]
  external: string[]
  symbols: Symbol[]
  markers: Marker[]
  endpoints: { kind: 'http' | 'rpc'; name: string; line: number }[]
  tables: string[]
  integrations: string[]
  fingerprints: { line: number; lines: number; hash: string }[]
}

const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|out|build|coverage|\.next|\.turbo|\.cache|__pycache__|\.venv|venv|target|vendor|Pods|DerivedData|dist-release|test-results)(\/|$)/
const MAX_FILE = 1024 * 1024
const MAX_FILES = 25000

/** Files tracked or not ignored by git (falls back to a filtered walk for non-git folders). */
export function listFiles(root: string): string[] {
  let files: string[] = []
  try {
    files = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], { maxBuffer: 256 * 1024 * 1024, timeout: 30000 })
      .toString()
      .split('\0')
      .filter(Boolean)
  } catch {
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (files.length >= MAX_FILES) return
        const p = join(dir, e.name)
        const rel = relative(root, p)
        if (SKIP_DIR.test(rel) || e.name.startsWith('.')) continue
        if (e.isDirectory()) walk(p)
        else if (e.isFile()) files.push(rel)
      }
    }
    walk(root)
  }
  return files.filter((f) => !SKIP_DIR.test(f)).slice(0, MAX_FILES)
}

/** Path aliases from tsconfig/jsconfig "paths" (e.g. "@shared/*" → "src/shared/*"). */
export function aliasesOf(root: string): [string, string][] {
  const out: [string, string][] = []
  for (const name of readdirSync(root).filter((n) => /^(ts|js)config.*\.json$/.test(n))) {
    try {
      const raw = readFileSync(join(root, name), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:"])\/\/.*$/gm, '$1').replace(/,(\s*[}\]])/g, '$1')
      const j = JSON.parse(raw) as { compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }
      const base = (j.compilerOptions?.baseUrl ?? '.').replace(/^\.\/?/, '')
      for (const [k, v] of Object.entries(j.compilerOptions?.paths ?? {})) {
        const prefix = k.replace(/\/\*$/, '')
        const target = (v[0] ?? '').replace(/\/\*$/, '')
        if (prefix && target && !out.some(([p]) => p === prefix)) out.push([prefix, [base, target].filter(Boolean).join('/').replace(/^\.\//, '')])
      }
    } catch {
      /* unreadable tsconfig */
    }
  }
  return out.sort((a, b) => b[0].length - a[0].length)
}

export function parseFile(root: string, path: string, prev?: FileRecord): FileRecord | null {
  let st
  try {
    st = statSync(join(root, path))
  } catch {
    return null
  }
  if (!st.isFile()) return null
  if (prev && prev.size === st.size && prev.mtime === st.mtimeMs) return prev
  const lang = langOf(path)
  const base: FileRecord = { path, lang, lines: 0, size: st.size, mtime: st.mtimeMs, hash: '', specs: [], deps: [], external: [], symbols: [], markers: [], endpoints: [], tables: [], integrations: [], fingerprints: [] }
  if (st.size > MAX_FILE || lang === 'other' || lang === 'json' && st.size > 200_000) return base
  let src: string
  try {
    src = readFileSync(join(root, path), 'utf8')
  } catch {
    return base
  }
  if (src.includes('\u0000')) return base
  base.lines = src.split('\n').length
  base.hash = hashString(src)
  if (CODE_LANGS.includes(lang) || lang === 'sql') {
    base.specs = importsOf(src, lang)
    base.symbols = symbolsOf(src, lang)
    base.markers = markersOf(src)
    base.endpoints = endpointsOf(src, lang)
    base.tables = tablesOf(src)
    base.integrations = integrationsOf(src, lang)
    base.fingerprints = bodyFingerprints(src, lang)
  } else if (lang === 'md') base.markers = markersOf(src).filter((m) => m.kind !== 'XXX')
  return base
}

/** Resolve every file's imports to repository files (the knowledge graph's edges). */
export function link(root: string, records: FileRecord[]): void {
  const files = new Set(records.map((r) => r.path))
  const aliases = aliasesOf(root)
  for (const r of records) {
    const deps = new Set<string>()
    const ext = new Set<string>()
    for (const s of r.specs) {
      const hit = r.lang === 'py' ? resolvePython(r.path, s, files) : resolveImport(r.path, s, files, aliases)
      if (hit) deps.add(hit)
      else if (!s.startsWith('.')) ext.add(s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0])
    }
    r.deps = [...deps]
    r.external = [...ext]
  }
}

const FRAMEWORKS: [RegExp, string][] = [
  [/^react$/, 'React'],
  [/^electron$/, 'Electron'],
  [/^next$/, 'Next.js'],
  [/^vue$/, 'Vue'],
  [/^svelte$/, 'Svelte'],
  [/^@angular\/core$/, 'Angular'],
  [/^express$/, 'Express'],
  [/^fastify$/, 'Fastify'],
  [/^hono$/, 'Hono'],
  [/^vite$|^electron-vite$/, 'Vite'],
  [/^vitest$/, 'Vitest'],
  [/^jest$/, 'Jest'],
  [/^@playwright\/test$|^playwright$/, 'Playwright'],
  [/^tailwindcss$/, 'Tailwind CSS'],
  [/^three$/, 'three.js'],
  [/^drizzle-orm$/, 'Drizzle ORM'],
  [/^prisma$|^@prisma\/client$/, 'Prisma'],
  [/^better-sqlite3$/, 'SQLite (better-sqlite3)'],
  [/^zod$/, 'Zod'],
  [/^zustand$/, 'Zustand'],
  [/^@anthropic-ai\/sdk$/, 'Anthropic SDK'],
  [/^openai$/, 'OpenAI SDK'],
  [/^@supabase\/supabase-js$/, 'Supabase']
]

function readJson<T>(p: string): T | null {
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as T
  } catch {
    return null
  }
}

/** Commands JARVIS may run in the sandbox for this repository. */
export function detectChecks(root: string): { checks: CheckCommand[]; testRunner: string | null; packageManager: string | null; scripts: Record<string, string>; frameworks: string[]; entryPoints: string[] } {
  const checks: CheckCommand[] = []
  const frameworks: string[] = []
  const entryPoints: string[] = []
  let testRunner: string | null = null
  let pm: string | null = null
  const pkg = readJson<{ main?: string; bin?: string | Record<string, string>; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>(join(root, 'package.json'))
  const scripts = pkg?.scripts ?? {}
  if (pkg) {
    pm = existsSync(join(root, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(root, 'yarn.lock')) ? 'yarn' : existsSync(join(root, 'bun.lockb')) ? 'bun' : 'npm'
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    for (const d of deps) for (const [re, name] of FRAMEWORKS) if (re.test(d) && !frameworks.includes(name)) frameworks.push(name)
    if (pkg.main) entryPoints.push(pkg.main)
    if (typeof pkg.bin === 'string') entryPoints.push(pkg.bin)
    else if (pkg.bin) entryPoints.push(...Object.values(pkg.bin))
    const bin = (n: string) => join('node_modules', '.bin', n)
    const has = (n: string) => existsSync(join(root, bin(n)))
    if (deps.includes('vitest') && has('vitest')) {
      testRunner = 'vitest'
      // A "unit" project (as in JARVIS) avoids tests that drive real apps.
      const unit = ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.js'].some((f) => existsSync(join(root, f)) && /name:\s*['"]unit['"]/.test(readFileSync(join(root, f), 'utf8')))
      checks.push({ id: 'vitest', label: unit ? 'Vitest (unit project)' : 'Vitest', kind: 'test', argv: [bin('vitest'), 'run', ...(unit ? ['--project', 'unit'] : [])] })
    } else if (deps.includes('jest') && has('jest')) {
      testRunner = 'jest'
      checks.push({ id: 'jest', label: 'Jest', kind: 'test', argv: [bin('jest'), '--ci'] })
    } else if (scripts.test && !/no test specified/.test(scripts.test)) {
      testRunner = 'npm test'
      checks.push({ id: 'npm-test', label: `${pm} test`, kind: 'test', argv: [pm, 'test'] })
    }
    if (deps.includes('typescript') && has('tsc'))
      for (const t of readdirSync(root).filter((n) => /^tsconfig(\.[\w-]+)?\.json$/.test(n) && !/base|build/.test(n)))
        if (!/"files"\s*:\s*\[\s*\]/.test(readFileSync(join(root, t), 'utf8'))) checks.push({ id: `tsc:${t}`, label: `TypeScript (${t})`, kind: 'typecheck', argv: [bin('tsc'), '--noEmit', '-p', t] })
    if (scripts.lint) checks.push({ id: 'lint', label: `${pm} run lint`, kind: 'lint', argv: [pm, 'run', 'lint'] })
    if (scripts.build) checks.push({ id: 'build', label: `${pm} run build`, kind: 'build', argv: [pm, 'run', 'build'] })
  }
  if (existsSync(join(root, 'pyproject.toml')) || existsSync(join(root, 'requirements.txt')) || existsSync(join(root, 'setup.py'))) {
    const txt = ['pyproject.toml', 'requirements.txt'].map((f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : '')).join('\n')
    for (const [re, name] of [[/\bdjango\b/i, 'Django'], [/\bflask\b/i, 'Flask'], [/\bfastapi\b/i, 'FastAPI'], [/\bpytest\b/i, 'pytest']] as [RegExp, string][]) if (re.test(txt)) frameworks.push(name)
    if (/\bpytest\b/i.test(txt) || existsSync(join(root, 'pytest.ini'))) {
      testRunner ??= 'pytest'
      checks.push({ id: 'pytest', label: 'pytest', kind: 'test', argv: ['python3', '-m', 'pytest', '-q'] })
    }
    pm ??= 'pip'
  }
  if (existsSync(join(root, 'go.mod'))) {
    frameworks.push('Go modules')
    testRunner ??= 'go test'
    checks.push({ id: 'go-test', label: 'go test', kind: 'test', argv: ['go', 'test', './...'] })
    checks.push({ id: 'go-vet', label: 'go vet', kind: 'lint', argv: ['go', 'vet', './...'] })
    pm ??= 'go'
  }
  if (existsSync(join(root, 'Cargo.toml'))) {
    frameworks.push('Rust (Cargo)')
    checks.push({ id: 'cargo-test', label: 'cargo test', kind: 'test', argv: ['cargo', 'test', '--offline'] })
    pm ??= 'cargo'
  }
  return { checks, testRunner, packageManager: pm, scripts, frameworks, entryPoints }
}

/** Module = the first two path segments under a source root (e.g. src/main, src/renderer). */
export const moduleOf = (p: string) => {
  const parts = p.split('/')
  if (parts.length <= 1) return '(root)'
  const depth = /^(src|lib|app|packages|apps|server|client)$/.test(parts[0]) ? 2 : 1
  return parts.slice(0, Math.min(depth, parts.length - 1)).join('/')
}

export function summarize(root: string, records: FileRecord[]): RepoSummary {
  const det = detectChecks(root)
  const byLang = new Map<string, { files: number; lines: number }>()
  for (const r of records) {
    const x = byLang.get(r.lang) ?? { files: 0, lines: 0 }
    x.files++
    x.lines += r.lines
    byLang.set(r.lang, x)
  }
  // Entry points: package main/bin plus conventional files.
  const conventional = records.filter((r) => /(^|\/)(main|index|app|server|cli)\.(tsx?|jsx?|py|go)$/.test(r.path) && r.path.split('/').length <= 4 && !isTestFile(r.path)).map((r) => r.path)
  const importedBy = new Map<string, number>()
  for (const r of records) for (const d of r.deps) importedBy.set(d, (importedBy.get(d) ?? 0) + 1)
  const entryPoints = [...new Set([...det.entryPoints, ...conventional.filter((p) => !importedBy.has(p))])].slice(0, 20)
  // Module graph.
  const mods = new Map<string, { files: number; out: Set<string>; in: Set<string> }>()
  for (const r of records) {
    const m = moduleOf(r.path)
    const x = mods.get(m) ?? { files: 0, out: new Set(), in: new Set() }
    x.files++
    mods.set(m, x)
  }
  for (const r of records)
    for (const d of r.deps) {
      const a = moduleOf(r.path)
      const b = moduleOf(d)
      if (a !== b) {
        mods.get(a)!.out.add(b)
        mods.get(b)?.in.add(a)
      }
    }
  const modules = [...mods.entries()].map(([dir, x]) => ({ dir, files: x.files, dependsOn: [...x.out].sort(), dependedOnBy: [...x.in].sort() })).sort((a, b) => b.files - a.files)
  // Duplicates: identical normalised bodies in different places.
  const fp = new Map<string, { file: string; line: number; lines: number }[]>()
  for (const r of records) for (const f of r.fingerprints) fp.set(f.hash, [...(fp.get(f.hash) ?? []), { file: r.path, line: f.line, lines: f.lines }])
  const duplicates = [...fp.values()].filter((v) => v.length > 1).map((v) => ({ files: v.slice(0, 6).map(({ file, line }) => ({ file, line })), lines: v[0].lines })).sort((a, b) => b.lines - a.lines).slice(0, 40)
  const integ = new Map<string, Set<string>>()
  for (const r of records) for (const h of r.integrations) integ.set(h, (integ.get(h) ?? new Set()).add(r.path))
  const weaknesses: string[] = []
  const cyc = modules.filter((m) => m.dependsOn.some((d) => modules.find((x) => x.dir === d)?.dependsOn.includes(m.dir)))
  if (cyc.length) weaknesses.push(`Modules that depend on each other (cycles): ${cyc.slice(0, 6).map((m) => m.dir).join(', ')}.`)
  const huge = records.filter((r) => CODE_LANGS.includes(r.lang) && r.lines > 1500 && !isTestFile(r.path)).sort((a, b) => b.lines - a.lines)
  if (huge.length) weaknesses.push(`Very large source files: ${huge.slice(0, 5).map((r) => `${r.path} (${r.lines} lines)`).join(', ')}.`)
  const hubs = [...importedBy.entries()].filter(([p, n]) => n >= 25 && !/types?\.(ts|d\.ts)$|\/types\//.test(p)).sort((a, b) => b[1] - a[1])
  if (hubs.length) weaknesses.push(`Highly coupled files (many importers — changes ripple widely): ${hubs.slice(0, 5).map(([p, n]) => `${p} (${n})`).join(', ')}.`)
  const src = records.filter((r) => CODE_LANGS.includes(r.lang) && !isTestFile(r.path))
  const tested = new Set(records.filter((r) => isTestFile(r.path)).flatMap((r) => r.deps))
  const untested = src.filter((r) => !tested.has(r.path) && r.lines > 150)
  if (src.length && untested.length / src.length > 0.5) weaknesses.push(`${untested.length} of ${src.length} source files over 150 lines are not imported by any test.`)
  if (duplicates.length) weaknesses.push(`${duplicates.length} blocks of duplicated code.`)
  return {
    files: records.length,
    lines: records.reduce((s, r) => s + r.lines, 0),
    languages: [...byLang.entries()].map(([lang, x]) => ({ lang, ...x })).sort((a, b) => b.lines - a.lines),
    frameworks: det.frameworks,
    entryPoints,
    packageManager: det.packageManager,
    scripts: det.scripts,
    testRunner: det.testRunner,
    checks: det.checks,
    modules,
    tables: records.flatMap((r) => r.tables.map((name) => ({ name, file: r.path }))).filter((t, i, a) => a.findIndex((x) => x.name === t.name) === i),
    endpoints: records.flatMap((r) => r.endpoints.map((e) => ({ ...e, file: r.path }))).slice(0, 2000),
    integrations: [...integ.entries()].map(([host, f]) => ({ host, files: [...f].slice(0, 10) })).sort((a, b) => b.files.length - a.files.length),
    markers: records.flatMap((r) => r.markers.map((m) => ({ ...m, file: r.path }))).slice(0, 1000),
    duplicates,
    weaknesses,
    edges: records.reduce((s, r) => s + r.deps.length, 0),
    symbols: records.reduce((s, r) => s + r.symbols.length, 0)
  }
}

/** Every file that depends on `path`, directly or transitively (the blast radius of a change). */
export function dependentsOf(records: FileRecord[], paths: string[], transitive = true): string[] {
  const rev = new Map<string, string[]>()
  for (const r of records) for (const d of r.deps) rev.set(d, [...(rev.get(d) ?? []), r.path])
  const seen = new Set<string>()
  const queue = [...paths]
  while (queue.length) {
    const p = queue.shift()!
    for (const q of rev.get(p) ?? [])
      if (!seen.has(q) && !paths.includes(q)) {
        seen.add(q)
        if (transitive) queue.push(q)
      }
  }
  return [...seen]
}

/** Tests affected by a change: test files that (transitively) import a changed file, or changed tests. */
export function relevantTests(records: FileRecord[], changed: string[]): string[] {
  const affected = new Set([...changed, ...dependentsOf(records, changed)])
  return [...affected].filter((p) => isTestFile(p) && CODE_LANGS.includes(langOf(p))).sort()
}

/** The whole (re)analysis: list, parse what changed since `prev`, link and summarise. Pure: no database. */
export function analyzeRepo(root: string, prev: FileRecord[]): { recs: FileRecord[]; summary: RepoSummary; parsed: number; files: number } {
  const old = new Map(prev.map((r) => [r.path, r]))
  const paths = listFiles(root)
  const recs: FileRecord[] = []
  let parsed = 0
  for (const path of paths) {
    const before = old.get(path)
    const r = parseFile(root, path, before)
    if (!r) continue
    if (r !== before) parsed++
    recs.push(r)
  }
  link(root, recs)
  return { recs, summary: summarize(root, recs), parsed, files: paths.length }
}
