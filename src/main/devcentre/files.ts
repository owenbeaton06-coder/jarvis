// Project files for the Development Centre. Every path is resolved inside a project root you opened (symlinks
// included); nothing is ever silently overwritten (saves check the file on disk hasn't changed, creates and
// renames refuse to replace) and deletes go to the macOS Trash, so they can be undone.
import { execFile } from 'node:child_process'
import { existsSync, promises as fs, realpathSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import type { DevEntry, DevFile, DevSearchHit } from '@shared/devcentre'

export const SENSITIVE_FILE = /(^|\/)(\.env(?!\.(example|sample|template|defaults)$)(\.[\w.-]+)?|[^/]*\.(pem|key|p12|pfx|keystore|jks|mobileprovision)|id_(rsa|ed25519|ecdsa|dsa)|\.npmrc|\.pypirc|\.netrc|\.git-credentials|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|service[-_]account[^/]*\.json|[^/]*\.tfstate)$/i
export const isSensitive = (p: string) => SENSITIVE_FILE.test(p)
const IGNORED_DIR = /^(node_modules|\.git|dist|out|build|coverage|\.next|\.turbo|\.cache|__pycache__|\.venv|venv|target|vendor|Pods|DerivedData|dist-release|test-results|\.DS_Store)$/
const MAX_TEXT = 5 * 1024 * 1024
const IMAGE: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' }

export class FileConflict extends Error {}

/** Absolute path of `rel` inside `root`; throws if it would leave the project (.., absolute paths, symlinks). */
export function within(root: string, rel: string): string {
  const base = realpathSync(root)
  const abs = resolve(base, rel.replace(/^\/+/, ''))
  if (abs !== base && !abs.startsWith(base + sep)) throw new Error('That path is outside the project.')
  // The nearest existing ancestor must also resolve inside the project (a symlink could point elsewhere).
  let p = abs
  while (!existsSync(p)) p = dirname(p)
  const real = realpathSync(p)
  if (real !== base && !real.startsWith(base + sep)) throw new Error('That path leads outside the project (symbolic link).')
  return abs
}
const relOf = (root: string, abs: string) => relative(realpathSync(root), abs).split(sep).join('/')

export async function list(root: string, rel = ''): Promise<DevEntry[]> {
  const dir = within(root, rel)
  const names = await fs.readdir(dir, { withFileTypes: true })
  const out: DevEntry[] = []
  for (const d of names) {
    if (d.name === '.git' || d.name === '.DS_Store') continue
    const abs = join(dir, d.name)
    let st
    try {
      st = await fs.stat(abs)
    } catch {
      continue // broken symlink
    }
    const path = relOf(root, abs)
    out.push({ name: d.name, path, dir: st.isDirectory(), size: st.size, mtime: st.mtimeMs, sensitive: !st.isDirectory() && isSensitive(path), ignored: IGNORED_DIR.test(d.name) })
  }
  return out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) : a.dir ? -1 : 1))
}

export async function read(root: string, rel: string): Promise<DevFile> {
  const abs = within(root, rel)
  const st = await fs.stat(abs)
  const path = relOf(root, abs)
  const img = IMAGE[extname(abs).toLowerCase()]
  if (img && st.size <= 10 * 1024 * 1024) return { kind: 'image', path, mtime: st.mtimeMs, size: st.size, dataUrl: `data:${img};base64,${(await fs.readFile(abs)).toString('base64')}` }
  if (st.size > MAX_TEXT) return { kind: 'too-large', path, mtime: st.mtimeMs, size: st.size }
  const buf = await fs.readFile(abs)
  if (buf.subarray(0, 8000).includes(0)) return { kind: 'binary', path, mtime: st.mtimeMs, size: st.size }
  return { kind: 'text', path, text: buf.toString('utf8'), mtime: st.mtimeMs, size: st.size, sensitive: isSensitive(path) }
}

/** Save. `expectedMtime` is the modification time the editor loaded; a different time on disk means someone
 *  else changed the file, and the save is refused (unless `force`, after you chose to overwrite). */
export async function write(root: string, rel: string, text: string, expectedMtime: number | null, force = false): Promise<{ mtime: number }> {
  const abs = within(root, rel)
  let mode: number | undefined
  if (existsSync(abs)) {
    const st = await fs.stat(abs)
    if (st.isDirectory()) throw new Error('That is a folder.')
    if (!force && expectedMtime !== null && Math.abs(st.mtimeMs - expectedMtime) > 1) throw new FileConflict(`${basename(abs)} changed on disk since you opened it.`)
    mode = st.mode
  } else if (expectedMtime !== null && !force) throw new FileConflict(`${basename(abs)} was deleted or moved since you opened it.`)
  const tmp = join(dirname(abs), `.${basename(abs)}.jarvis-${process.pid}-${Date.now()}.tmp`)
  await fs.writeFile(tmp, text, { encoding: 'utf8', mode })
  await fs.rename(tmp, abs)
  return { mtime: (await fs.stat(abs)).mtimeMs }
}

export async function create(root: string, rel: string, kind: 'file' | 'folder'): Promise<string> {
  const abs = within(root, rel)
  if (existsSync(abs)) throw new Error(`${basename(abs)} already exists.`)
  if (kind === 'folder') await fs.mkdir(abs, { recursive: true })
  else {
    await fs.mkdir(dirname(abs), { recursive: true })
    await fs.writeFile(abs, '', { flag: 'wx' })
  }
  return relOf(root, abs)
}

/** Rename or move inside the project; never replaces an existing file. */
export async function move(root: string, from: string, to: string): Promise<string> {
  const a = within(root, from)
  const b = within(root, to)
  if (a === within(root, '')) throw new Error('The project folder itself cannot be moved here.')
  if (existsSync(b)) throw new Error(`${basename(b)} already exists there.`)
  if (b.startsWith(a + sep)) throw new Error('A folder cannot be moved into itself.')
  await fs.mkdir(dirname(b), { recursive: true })
  await fs.rename(a, b)
  return relOf(root, b)
}

/** Move to the Trash (recoverable). */
export async function trash(root: string, rel: string, trashItem: (abs: string) => Promise<void>): Promise<void> {
  const abs = within(root, rel)
  if (abs === within(root, '')) throw new Error('The project folder itself cannot be deleted here.')
  await trashItem(abs)
}

/** Text search across the project (git grep when it is a repository: fast and respects .gitignore). Sensitive
 *  files and dependency folders are never searched. */
export function search(root: string, query: string, o: { regex?: boolean; caseSensitive?: boolean; wholeWord?: boolean; limit?: number } = {}): Promise<DevSearchHit[]> {
  const limit = o.limit ?? 1000
  if (!query) return Promise.resolve([])
  const args = ['-C', root, 'grep', '-n', '-I', '-z', '--untracked', '--exclude-standard', '--no-color', '--full-name', o.regex ? '-E' : '-F']
  if (!o.caseSensitive) args.push('-i')
  if (o.wholeWord) args.push('-w')
  args.push('-e', query, '--', '.', ':!**/node_modules/**', ':!**/dist/**', ':!**/out/**', ':!**/*.min.js', ':!**/package-lock.json')
  return new Promise((ok, fail) => {
    execFile('git', args, { maxBuffer: 64 * 1024 * 1024, timeout: 20000 }, (err, stdout) => {
      // git grep exits 1 when nothing matched; 128 outside a repository (then: --no-index).
      const code = (err as { code?: number } | null)?.code
      if (err && code === 1) return ok([])
      if (err && code === 128 && !args.includes('--no-index')) {
        const i = args.indexOf('--untracked')
        args.splice(i, 2, '--no-index')
        return execFile('git', args, { maxBuffer: 64 * 1024 * 1024, timeout: 20000, cwd: root }, (e2, out2) => (e2 && (e2 as { code?: number }).code !== 1 ? fail(new Error(e2.message)) : ok(parse(out2 ?? ''))))
      }
      if (err) return fail(new Error(err.message))
      ok(parse(stdout))
    })
  })
  function parse(out: string): DevSearchHit[] {
    const hits: DevSearchHit[] = []
    for (const row of out.split('\n')) {
      if (!row) continue
      const [path, line, ...rest] = row.split('\0')
      if (!path || isSensitive(path)) continue
      hits.push({ path, line: Number(line), text: rest.join('\0').slice(0, 400) })
      if (hits.length >= limit) break
    }
    return hits
  }
}

/** All files (for quick-open), excluding dependencies and sensitive files. */
export function allFiles(root: string): Promise<string[]> {
  return new Promise((ok) => {
    execFile('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], { maxBuffer: 128 * 1024 * 1024, timeout: 20000 }, async (err, out) => {
      if (!err) return ok(out.split('\0').filter((p) => p && !isSensitive(p) && !/(^|\/)node_modules\//.test(p)).slice(0, 50000))
      // Not a repository: a bounded walk.
      const files: string[] = []
      const walk = async (rel: string, depth: number) => {
        if (depth > 12 || files.length > 20000) return
        for (const e of await list(root, rel).catch(() => [])) {
          if (e.ignored) continue
          if (e.dir) await walk(e.path, depth + 1)
          else if (!e.sensitive) files.push(e.path)
        }
      }
      await walk('', 0)
      ok(files)
    })
  })
}
