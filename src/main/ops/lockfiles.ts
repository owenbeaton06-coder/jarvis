// Reads the lock files of a project folder and lists its PUBLIC packages with their exact versions.
// Anything that may be private (other registries, git links, local folders) is counted, never named, because the
// list is sent to a public database.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export interface LockPackage { name: string; version: string; direct: boolean; ecosystem: string }
export interface LockRead { packages: LockPackage[]; skipped: number }

const collect = (ecosystem: string) => {
  const out = new Map<string, LockPackage>()
  let skipped = 0
  return {
    skip: () => { skipped++ },
    add: (name: string, version: string, direct: boolean) => { const k = `${name}@${version}`; out.set(k, { name, version, ecosystem, direct: direct || !!out.get(k)?.direct }) },
    done: (): LockRead => ({ packages: [...out.values()], skipped })
  }
}
const json = <T>(text: string, file: string): T => { try { return JSON.parse(text) as T } catch { throw new Error(`That ${file} is not valid.`) } }
const NPM = /^https:\/\/registry\.(npmjs\.org|yarnpkg\.com)\//

interface PackageJson { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
const names = (p: PackageJson): Set<string> => new Set([...Object.keys(p.dependencies ?? {}), ...Object.keys(p.devDependencies ?? {})])

/** package-lock.json, version 2 or 3. */
export function lockPackages(text: string): LockRead {
  const j = json<{ packages?: Record<string, PackageJson & { version?: string; resolved?: string; link?: boolean; name?: string }> }>(text, 'package-lock.json')
  if (!j.packages) throw new Error('That package-lock.json is an old kind. Run npm install once with a current npm, then try again.')
  const own = names(j.packages[''] ?? {}), c = collect('npm')
  for (const [path, p] of Object.entries(j.packages)) {
    const i = path.lastIndexOf('node_modules/')
    if (i < 0 || p.link) continue
    const name = p.name ?? path.slice(i + 13)
    if (!p.version || !NPM.test(p.resolved ?? '')) { c.skip(); continue }
    c.add(name, p.version, own.has(name) && i === 0)
  }
  return c.done()
}

/** Which npm packages come from a private registry, from the project's own .npmrc or .yarnrc.yml. */
export function privateNpm(npmrc: string): (name: string) => boolean {
  const scopes = new Set([...npmrc.matchAll(/^\s*(@[^:\s]+):registry\s*=\s*(\S+)/gm)].filter((m) => !/registry\.npmjs\.org/.test(m[2])).map((m) => m[1]))
  const main = /^\s*registry\s*=\s*(\S+)/m.exec(npmrc)?.[1] ?? /^npmRegistryServer:\s*["']?([^"'\s]+)/m.exec(npmrc)?.[1]
  const all = !!main && !/registry\.(npmjs\.org|yarnpkg\.com)/.test(main)
  const yarnScopes = /^npmScopes:/m.test(npmrc)
  return (name) => all || (name.startsWith('@') && (yarnScopes || scopes.has(name.split('/')[0])))
}
/** yarn.lock, classic and modern. */
export function yarnPackages(text: string, own: Set<string>, isPrivate: (n: string) => boolean): LockRead {
  const c = collect('npm')
  for (const block of text.split(/\n(?=\S)/)) {
    const head = /^"?((?:@[^@/"\s]+\/)?[^@"\s,]+)@([^\n]*):\s*$/m.exec(block.split('\n')[0])
    if (!head) continue
    const version = /^ {2}version:? "?([^"\n]+)"?$/m.exec(block)?.[1]
    if (!version) continue
    const modern = /^ {2}resolution: "([^"]+)"/m.exec(block)?.[1]
    if (modern && /@workspace:/.test(modern)) continue
    // An alias ("a@npm:b@1") is installed under another name: the real one is in the address.
    const name = modern ? modern.slice(0, modern.indexOf('@', 1)) : head[1]
    const url = /^ {2}resolved "([^"]+)"/m.exec(block)?.[1]
    const real = url && /registry\.(?:npmjs\.org|yarnpkg\.com)\/((?:@[^/]+\/)?[^/]+)\/-\//.exec(url)?.[1]
    const ok = modern ? /@npm:/.test(modern) && !/__archiveUrl/.test(modern) : NPM.test(url ?? '')
    if (!ok || isPrivate(name)) { c.skip(); continue }
    c.add(real ? decodeURIComponent(real) : name, version, own.has(head[1]))
  }
  return c.done()
}
/** pnpm-lock.yaml, versions 5 to 9: only the keys of its "packages" part are needed. */
export function pnpmPackages(text: string, own: Set<string>, isPrivate: (n: string) => boolean): LockRead {
  const c = collect('npm')
  // Newer files have two parts: pnpm itself, then the project. Both are read.
  const parts = [...text.matchAll(/^packages:\s*\n([\s\S]*?)(?=^\S|(?![\s\S]))/gm)].map((m) => m[1])
  for (const block of parts.flatMap((p) => p.split(/\n(?= {2}\S)/))) {
    const key = /^ {2}'?\/?([^'\n]+?)'?:\s*$/m.exec(block)?.[1]?.replace(/\(.*$/, '')
    if (!key) continue
    const m = /^((?:@[^/]+\/)?[^/@]+)[@/](\d[^_/]*)(?:_.*)?$/.exec(key)
    if (!m || /tarball:/.test(block) || isPrivate(m[1])) { c.skip(); continue }
    c.add(m[1], m[2], own.has(m[1]))
  }
  return c.done()
}

const py = (n: string): string => n.toLowerCase().replace(/[-_.]+/g, '-')
const blocks = (toml: string): string[] => toml.split(/^\[\[package\]\]\s*$/m).slice(1)
const field = (b: string, k: string): string | undefined => new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm').exec(b)?.[1]
/** Names a pyproject.toml asks for itself. */
export function pyprojectNames(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(/^\s*[\w-]+\s*=\s*\[([\s\S]*?)\]\s*$/gm)) for (const q of m[1].matchAll(/["']([A-Za-z0-9][\w.-]*)/g)) out.add(py(q[1]))
  for (const s of text.split(/^\[/m)) if (/^tool\.poetry\.(?:group\.[\w-]+\.)?(?:dev-)?dependencies\]/.test(s)) for (const m of s.matchAll(/^([\w.-]+)\s*=/gm)) out.add(py(m[1]))
  return out
}
/** poetry.lock: a package from anywhere but PyPI has its own [package.source]. */
export function poetryPackages(text: string, own: Set<string>): LockRead {
  const c = collect('PyPI')
  for (const b of blocks(text)) {
    const n = field(b, 'name'), v = field(b, 'version')
    if (!n || !v || /^\[package\.source\]/m.test(b)) c.skip()
    else c.add(py(n), v, own.has(py(n)))
  }
  return c.done()
}
/** uv.lock: every package names its source. The project itself is "virtual" or "editable". */
export function uvPackages(text: string, own: Set<string>): LockRead {
  const c = collect('PyPI')
  for (const b of blocks(text)) {
    const n = field(b, 'name'), v = field(b, 'version'), src = /^source\s*=\s*\{([^}]*)\}/m.exec(b)?.[1] ?? ''
    if (/\b(virtual|editable)\b/.test(src)) continue
    if (!n || !v || !/registry\s*=\s*"https:\/\/pypi\.org\//.test(src)) c.skip()
    else c.add(py(n), v, own.has(py(n)))
  }
  return c.done()
}
export function pipfilePackages(text: string): LockRead {
  const j = json<{ _meta?: { sources?: { name: string; url: string }[] }; default?: Record<string, { version?: string; index?: string }>; develop?: Record<string, { version?: string; index?: string }> }>(text, 'Pipfile.lock')
  const open = new Set((j._meta?.sources ?? []).filter((s) => /^https:\/\/pypi\.org\//.test(s.url)).map((s) => s.name))
  const onlyOpen = open.size === (j._meta?.sources ?? []).length, c = collect('PyPI')
  for (const [n, p] of [...Object.entries(j.default ?? {}), ...Object.entries(j.develop ?? {})]) {
    // "index" is written only for packages the project asks for itself.
    if (!p.version?.startsWith('==') || !(p.index ? open.has(p.index) : onlyOpen)) c.skip()
    else c.add(py(n), p.version.slice(2), !!p.index)
  }
  return c.done()
}
/** requirements.txt: only exact versions ("==") can be checked. */
export function requirementPackages(text: string): LockRead {
  const c = collect('PyPI')
  const elsewhere = /^\s*(-i|--index-url|--extra-index-url|-f|--find-links)\b(?!.*https:\/\/pypi\.org\/)/m.test(text)
  for (const raw of text.split('\n')) {
    const l = raw.replace(/(^|\s)#.*$/, '').trim()
    if (!l || l.startsWith('-')) continue
    const m = /^([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*===?\s*([\w.!+-]+)/.exec(l)
    if (!m || elsewhere) c.skip()
    else c.add(py(m[1]), m[2], true)
  }
  return c.done()
}
/** Cargo.lock: the project's own crates have no source. */
export function cargoPackages(text: string, toml: string): LockRead {
  const c = collect('crates.io'), own = new Set<string>()
  for (const s of toml.split(/^\[/m)) if (/^(?:[\w.'()"= -]+\.)?(?:dev-|build-)?dependencies\]/.test(s)) for (const m of s.matchAll(/^([\w-]+)\s*[=.]/gm)) own.add(m[1])
  for (const b of blocks(text)) {
    const n = field(b, 'name'), v = field(b, 'version'), src = field(b, 'source')
    if (!src) continue
    if (!n || !v || !/^registry\+https:\/\/github\.com\/rust-lang\/crates\.io-index|^sparse\+https:\/\/index\.crates\.io\//.test(src)) c.skip()
    else c.add(n, v, own.has(n))
  }
  return c.done()
}
/** go.mod lists every module in use. Modules of the same owner as the project may be private, so they are not named. */
export function goPackages(text: string): LockRead {
  const c = collect('Go')
  const owner = (/^module\s+(\S+)/m.exec(text)?.[1] ?? '').split('/').slice(0, 2).join('/')
  const swapped = new Set([...text.matchAll(/^\s*(?:replace\s+)?(\S+)(?:\s+v\S+)?\s+=>/gm)].map((m) => m[1]))
  const lines = [...text.matchAll(/^require\s*\(([\s\S]*?)^\)/gm)].flatMap((m) => m[1].split('\n')).concat([...text.matchAll(/^require\s+([^(\n]+)$/gm)].map((m) => m[1]))
  for (const l of lines) {
    const m = /^\s*([\w.-]+\.[a-z]+\/\S+|[\w.-]+\.[a-z]+)\s+v(\S+)(.*)$/.exec(l)
    if (!m) continue
    if (swapped.has(m[1]) || (owner && (m[1] === owner || m[1].startsWith(`${owner}/`)))) c.skip()
    else c.add(m[1], m[2].replace(/\+incompatible$/, ''), !/\/\/\s*indirect/.test(m[3]))
  }
  return c.done()
}
export function gemPackages(text: string): LockRead {
  const c = collect('RubyGems')
  const own = new Set([...(/^DEPENDENCIES\n((?: {2}.*\n?)*)/m.exec(text)?.[1] ?? '').matchAll(/^ {2}([\w.-]+)/gm)].map((m) => m[1]))
  for (const part of text.split(/\n(?=[A-Z])/)) {
    if (!/^(GEM|GIT|PATH)\b/.test(part)) continue
    const remotes = [...part.matchAll(/^ {2}remote: (\S+)/gm)].map((m) => m[1])
    const open = part.startsWith('GEM') && remotes.length > 0 && remotes.every((r) => /^https?:\/\/rubygems\.org\//.test(r))
    for (const m of part.matchAll(/^ {4}([\w.-]+) \(([^)]+)\)/gm)) {
      // "1.2.3-arm64-darwin" is version 1.2.3 built for one kind of computer.
      if (open) c.add(m[1], m[2].split('-')[0], own.has(m[1]))
      else if (!part.startsWith('PATH')) c.skip()
    }
  }
  return c.done()
}
export function composerPackages(text: string, composer: string): LockRead {
  type P = { name?: string; version?: string; 'notification-url'?: string }
  const j = json<{ packages?: P[]; 'packages-dev'?: P[] }>(text, 'composer.lock'), c = collect('Packagist')
  const root = composer ? json<{ require?: Record<string, string>; 'require-dev'?: Record<string, string> }>(composer, 'composer.json') : {}
  const own = new Set([...Object.keys(root.require ?? {}), ...Object.keys(root['require-dev'] ?? {})])
  for (const p of [...(j.packages ?? []), ...(j['packages-dev'] ?? [])]) {
    if (!p.name || !p.version || !/^v?\d/.test(p.version) || p['notification-url'] !== 'https://packagist.org/downloads/') c.skip()
    else c.add(p.name, p.version.replace(/^v/, ''), own.has(p.name))
  }
  return c.done()
}

export const LOCK_FILES = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'uv.lock', 'poetry.lock', 'Pipfile.lock', 'requirements.txt', 'Cargo.lock', 'go.mod', 'Gemfile.lock', 'composer.lock'] as const
/** Every lock file in the folder itself (not in the folders inside it). */
export function readProject(dir: string): LockRead & { files: string[]; notes: string[] } {
  const read = (f: string): string => { const p = join(dir, f); if (!existsSync(p)) return ''; if (statSync(p).size > 30e6) throw new Error(`That ${f} is too large.`); return readFileSync(p, 'utf8') }
  let files: string[] = LOCK_FILES.filter((f) => existsSync(join(dir, f)))
  if (!files.length) throw new Error(`That folder has no list of packages JARVIS can read. It reads ${LOCK_FILES.slice(0, -1).join(', ')} and ${LOCK_FILES.at(-1)}.`)
  // A real Python lock file says more than requirements.txt, so the looser one is not needed.
  if (files.some((f) => ['uv.lock', 'poetry.lock', 'Pipfile.lock'].includes(f))) files = files.filter((f) => f !== 'requirements.txt')
  const own = (): Set<string> => { const t = read('package.json'); return t ? names(json<PackageJson>(t, 'package.json')) : new Set() }
  const priv = () => privateNpm(`${read('.npmrc')}\n${read('.yarnrc.yml')}`)
  const readers: Record<string, (t: string) => LockRead> = {
    'package-lock.json': lockPackages,
    'yarn.lock': (t) => yarnPackages(t, own(), priv()),
    'pnpm-lock.yaml': (t) => pnpmPackages(t, own(), priv()),
    'uv.lock': (t) => uvPackages(t, pyprojectNames(read('pyproject.toml'))),
    'poetry.lock': (t) => poetryPackages(t, pyprojectNames(read('pyproject.toml'))),
    'Pipfile.lock': pipfilePackages, 'requirements.txt': requirementPackages,
    'Cargo.lock': (t) => cargoPackages(t, read('Cargo.toml')), 'go.mod': goPackages, 'Gemfile.lock': gemPackages,
    'composer.lock': (t) => composerPackages(t, read('composer.json'))
  }
  const all = new Map<string, LockPackage>()
  const notes: string[] = []
  let skipped = 0
  for (const f of files) {
    const r = readers[f](read(f))
    skipped += r.skipped
    for (const p of r.packages) { const k = `${p.ecosystem}|${p.name}|${p.version}`; all.set(k, { ...p, direct: p.direct || !!all.get(k)?.direct }) }
    if (f === 'requirements.txt') notes.push('requirements.txt lists only what the project asks for. Packages those bring along are not checked, nor are lines without an exact version (==).')
  }
  return { packages: [...all.values()], skipped, files, notes }
}
