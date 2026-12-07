// The controlled development environment. JARVIS works only in its own git worktree on its own branch
// (jarvis/…), never in the user's working copy. Repository code (tests, builds, scripts) runs only
// under the macOS sandbox: no network unless a command needs it, writes only inside the worktree and
// temporary folders, no reading of credentials, keychains, mail or personal documents, and an
// environment without secrets. Only detected check commands run — never arbitrary shell.
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export function git(cwd: string, args: string[], o: { timeoutMs?: number; maxBuffer?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile('git', ['-C', cwd, ...args], { timeout: o.timeoutMs ?? 60000, maxBuffer: o.maxBuffer ?? 64 * 1024 * 1024, env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).toString().trim().slice(0, 600))) : resolve(stdout.toString())))
  )
}

export async function isRepo(root: string): Promise<boolean> {
  return git(root, ['rev-parse', '--is-inside-work-tree']).then((s) => s.trim() === 'true', () => false)
}

export const BRANCH_PREFIX = 'jarvis/'

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'task'
}

export interface Worktree {
  dir: string
  branch: string
  base: string
}

/** A fresh worktree on a new JARVIS branch from the repository's current HEAD. */
export async function createWorktree(root: string, dir: string, branch: string): Promise<Worktree> {
  if (!branch.startsWith(BRANCH_PREFIX)) throw new Error('JARVIS only creates branches under jarvis/.')
  const base = (await git(root, ['rev-parse', 'HEAD'])).trim()
  mkdirSync(join(dir, '..'), { recursive: true })
  await git(root, ['worktree', 'add', '-b', branch, dir, base])
  // Dependencies: a real node_modules folder of links to the installed packages, so tools can write
  // their caches inside the worktree while the packages themselves stay read-only.
  const nm = join(root, 'node_modules')
  if (existsSync(nm) && !existsSync(join(dir, 'node_modules'))) {
    mkdirSync(join(dir, 'node_modules'))
    for (const e of readdirSync(nm)) if (!e.startsWith('.') || e === '.bin') symlinkSync(join(nm, e), join(dir, 'node_modules', e))
  }
  return { dir, branch, base }
}

/** Remove JARVIS's worktree and branch (the rollback). Never touches other branches. */
export async function removeWorktree(root: string, wt: { dir: string; branch: string }): Promise<void> {
  if (!wt.branch.startsWith(BRANCH_PREFIX)) throw new Error('Refusing to delete a branch JARVIS did not create.')
  await git(root, ['worktree', 'remove', '--force', wt.dir]).catch(() => rmSync(wt.dir, { recursive: true, force: true }))
  await git(root, ['worktree', 'prune']).catch(() => undefined)
  await git(root, ['branch', '-D', wt.branch]).catch(() => undefined)
}

/** Keep the linked node_modules out of commits without touching the repository's own ignore files. */
function excludesFile(): string {
  const f = join(tmpdir(), 'jarvis-worktree-exclude')
  if (!existsSync(f)) writeFileSync(f, 'node_modules\nnode_modules/\n')
  return f
}
const X = () => ['-c', `core.excludesFile=${excludesFile()}`]

/** The change in a worktree relative to its base (including new files), as a unified diff. */
export async function diff(wt: Worktree, context = 3): Promise<{ patch: string; files: { status: string; path: string }[] }> {
  await git(wt.dir, [...X(), 'add', '-A', '-N', '--', '.']).catch(() => undefined)
  const patch = await git(wt.dir, ['diff', `--unified=${context}`, '--no-color', wt.base, '--', '.', ':(exclude)node_modules'])
  const names = await git(wt.dir, ['diff', '--name-status', wt.base, '--', '.', ':(exclude)node_modules'])
  const files = names
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [status, ...rest] = l.split('\t')
      return { status: status[0] === 'A' ? 'added' : status[0] === 'D' ? 'deleted' : status[0] === 'R' ? 'renamed' : 'modified', path: rest.at(-1)! }
    })
  return { patch, files }
}

export async function commit(wt: Worktree, message: string): Promise<string | null> {
  await git(wt.dir, [...X(), 'add', '-A', '--', '.'])
  const staged = (await git(wt.dir, ['diff', '--cached', '--name-only'])).trim()
  if (!staged) return null
  await git(wt.dir, ['-c', 'user.name=JARVIS', '-c', 'user.email=jarvis@localhost', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message.slice(0, 4000)])
  return (await git(wt.dir, ['rev-parse', 'HEAD'])).trim()
}

/** Merge a JARVIS branch into the user's current branch (HIGH risk: only after approval). */
export async function mergeInto(root: string, branch: string): Promise<string> {
  if (!branch.startsWith(BRANCH_PREFIX)) throw new Error('Only JARVIS branches can be merged this way.')
  const dirty = (await git(root, ['status', '--porcelain', '--untracked-files=no'])).trim()
  if (dirty) throw new Error('Your working copy has uncommitted changes; commit or stash them first so nothing of yours is mixed in.')
  const current = (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
  await git(root, ['-c', 'user.name=JARVIS', '-c', 'user.email=jarvis@localhost', '-c', 'commit.gpgsign=false', 'merge', '--no-ff', '-m', `Merge ${branch} (JARVIS, approved)`, branch])
  return `Merged ${branch} into ${current}.`
}

// ---------------- sandbox ----------------

/** Only what tools need; never API keys, tokens or the app's own secrets. */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const keep = ['PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'SHELL', 'TERM', 'TMPDIR']
  const env: Record<string, string> = {}
  for (const k of keep) if (process.env[k]) env[k] = process.env[k]!
  env.PATH = [env.PATH ?? '', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':')
  return { ...env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', ...extra }
}

const esc = (p: string) => p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/** A macOS sandbox profile confining a command to `workdir`. */
export function sandboxProfile(workdir: string, o: { network?: boolean; readable?: string[] } = {}): string {
  const home = homedir()
  const secretDirs = ['.ssh', '.aws', '.gnupg', '.config/gh', '.docker', '.kube', '.netrc', '.npmrc', '.pypirc', 'Library/Keychains', 'Library/Application Support', 'Library/Mail', 'Library/Messages', 'Library/Cookies', 'Library/Safari', 'Documents', 'Desktop', 'Downloads', 'Pictures', 'Movies', 'Music']
  return [
    '(version 1)',
    '(allow default)',
    o.network ? '' : '(deny network*)',
    '(allow network* (local unix))',
    `(deny file-write* (require-not (require-any (subpath "${esc(workdir)}") (subpath "/private/var/folders") (subpath "/private/tmp") (subpath "${esc(tmpdir())}") (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr") (literal "/dev/tty") (regex #"^/dev/ttys"))))`,
    `(deny file-read* ${secretDirs.map((d) => `(subpath "${esc(join(home, d))}")`).join(' ')})`,
    // The worktree itself may live under Application Support (JARVIS's data folder): allow it explicitly.
    `(allow file-read* file-write* (subpath "${esc(workdir)}"))`,
    ...(o.readable ?? []).map((r) => `(allow file-read* (subpath "${esc(r)}"))`)
  ]
    .filter(Boolean)
    .join('\n')
}

export interface RunResult {
  code: number | null
  output: string
  timedOut: boolean
  ms: number
}

/** Run an allowed command in the sandbox, streaming output lines. */
export function runSandboxed(argv: string[], workdir: string, o: { network?: boolean; timeoutMs?: number; onLine?: (line: string) => void; signal?: AbortSignal; readable?: string[] } = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    const t0 = Date.now()
    const profile = sandboxProfile(workdir, { network: o.network, readable: o.readable })
    const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, ...argv], { cwd: workdir, env: cleanEnv(), detached: true })
    let out = ''
    let partial = ''
    let timedOut = false
    const feed = (b: Buffer) => {
      const s = b.toString()
      out = (out + s).slice(-400_000)
      const lines = (partial + s).split('\n')
      partial = lines.pop() ?? ''
      for (const l of lines) o.onLine?.(l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''))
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
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, o.timeoutMs ?? 10 * 60_000)
    o.signal?.addEventListener('abort', kill, { once: true })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (partial) o.onLine?.(partial)
      resolve({ code, output: out, timedOut, ms: Date.now() - t0 })
    })
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: -1, output: `${out}\n${e.message}`, timedOut, ms: Date.now() - t0 })
    })
  })
}
