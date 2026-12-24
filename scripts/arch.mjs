// Reads JARVIS's own source and describes how it is built: modules, what each uses, its database tables, its
// methods, its tools and its tests. Runs while JARVIS is being built (see electron.vite.config.ts), offline.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

const walk = (dir, out = []) => { for (const f of existsSync(dir) ? readdirSync(dir) : []) { const p = join(dir, f); if (f === 'node_modules' || f === 'dist' || f.startsWith('.')) continue; if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(f) && !f.endsWith('.d.ts')) out.push(p) } return out }
const LAYERS = [['src/main', 'main'], ['src/renderer/src', 'screen'], ['src/shared', 'shared'], ['src/web', 'web'], ['server/src', 'server'], ['src/preload', 'main']]
/** 'src/main/security/service.ts' → 'main/security'; a file directly in a layer belongs to that layer's core. */
export function moduleOf(rel) {
  const p = rel.split(sep).join('/')
  const l = LAYERS.find(([d]) => p.startsWith(`${d}/`))
  if (!l) return null
  const rest = p.slice(l[0].length + 1).split('/')
  return `${l[0] === 'src/preload' ? 'preload' : l[1]}/${rest.length > 1 ? rest[0] : l[1] === 'shared' ? rest[0].replace(/\.tsx?$/, '') : 'core'}`
}
export function architecture(root) {
  const files = LAYERS.flatMap(([d]) => walk(join(root, d)))
  const mods = new Map()
  const known = new Set(files)
  const find = (base) => [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((p) => known.has(p)) ?? null
  const target = (from, spec) => (spec.startsWith('@shared/') ? find(resolve(root, 'src/shared', spec.slice(8))) : spec.startsWith('@renderer/') ? find(resolve(root, 'src/renderer/src', spec.slice(10))) : spec.startsWith('.') ? find(resolve(dirname(from), spec)) : null)
  const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^'"\n;]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)(\.)?/g
  for (const f of files) {
    const rel = relative(root, f).split(sep).join('/')
    const id = moduleOf(rel)
    const text = readFileSync(f, 'utf8')
    const lines = text.split('\n').length
    const m = mods.get(id) ?? { id, layer: rel.startsWith('src/main') || rel.startsWith('src/preload') ? 'main' : LAYERS.find(([d]) => rel.startsWith(d))[1], files: 0, lines: 0, biggest: { file: rel, lines: 0 }, uses: {}, tests: 0, tables: new Set(), calls: new Set(), tools: new Set() }
    m.files++; m.lines += lines
    if (lines > m.biggest.lines) m.biggest = { file: rel, lines }
    // Type-only imports vanish when JARVIS is built, so they are not real dependencies.
    for (const x of text.matchAll(IMPORT)) { if (x[1] || (x[3] && x[4])) continue; const t = target(f, x[2] ?? x[3]); const to = t && moduleOf(relative(root, t)); if (to && to !== id) m.uses[to] = (m.uses[to] ?? 0) + 1 }
    if (!rel.includes('/migrations/')) for (const x of text.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN)\s+([a-z][a-z0-9]*_[a-z0-9_]+|tasks|notes|projects|memories|reports|contacts|jobs|messages|conversations|settings|goals|notifications)\b/g)) m.tables.add(x[1])
    if (m.layer === 'screen') for (const x of text.matchAll(/\bcall(?:<[^>(]*>)?\(\s*'([a-zA-Z0-9]+)\.[a-zA-Z0-9]+'/g)) m.calls.add(x[1])
    if (id === 'main/tools') for (const x of text.matchAll(/defineTool\(\{\s*name: '([a-z_0-9]+)'/g)) m.tools.add(x[1])
    mods.set(id, m)
  }
  const tests = [...walk(join(root, 'tests')), ...walk(join(root, 'server/tests'))]
  for (const t of tests.filter((x) => x.endsWith('.test.ts'))) { const seen = new Set(); for (const x of readFileSync(t, 'utf8').matchAll(IMPORT)) { const p = target(t, x[2] ?? x[3]); const id = p && moduleOf(relative(root, p)); if (id) seen.add(id) } for (const id of seen) if (mods.has(id)) mods.get(id).tests++ }
  const created = new Set()
  for (const f of walk(join(root, 'src/main/db/migrations'))) for (const x of readFileSync(f, 'utf8').matchAll(/CREATE (?:VIRTUAL )?TABLE (?:IF NOT EXISTS )?([a-z_0-9]+)/g)) created.add(x[1])
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const lock = existsSync(join(root, 'package-lock.json')) ? JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) : { packages: {} }
  const direct = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})])
  const packages = new Map()
  for (const [path, p] of Object.entries(lock.packages ?? {})) { const name = path.split('node_modules/').pop(); if (!path || !p.version || p.link || !String(p.resolved ?? '').startsWith('https://registry.npmjs.org/')) continue; const k = `${name}@${p.version}`; const old = packages.get(k); packages.set(k, { name, version: p.version, dev: !!p.dev && (old?.dev ?? true), direct: direct.has(name) && path === `node_modules/${name}` || !!old?.direct }) }
  let commit = ''
  try { commit = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { /* not a git checkout */ }
  const api = join(root, 'src/shared/api.ts')
  return {
    version: pkg.version, commit, builtAt: new Date().toISOString(), tables: created.size, testFiles: tests.filter((t) => /\.(test|spec)\.ts$/.test(t)).length,
    methods: existsSync(api) ? new Set([...readFileSync(api, 'utf8').matchAll(/^ {2}'([a-zA-Z0-9]+\.[a-zA-Z0-9]+)'/gm)].map((x) => x[1])).size : 0,
    modules: [...mods.values()].map((m) => ({ ...m, tables: [...m.tables].filter((t) => created.has(t)).sort(), calls: [...m.calls].sort(), tools: [...m.tools].sort() })).sort((a, b) => b.lines - a.lines),
    packages: [...packages.values()]
  }
}
/** Vite plugin: `import map from 'virtual:arch'`. */
export const archPlugin = (root) => ({ name: 'jarvis-arch', resolveId: (id) => (id === 'virtual:arch' ? '\0virtual:arch' : null), load: (id) => (id === '\0virtual:arch' ? `export default ${JSON.stringify(architecture(root))}` : null) })
