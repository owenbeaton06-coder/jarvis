// Git for the Development Centre: status, staging, commits, branches, history, diffs, merges, pull and push.
// Push needs your explicit confirmation every time and is never forced; discarding changes moves untracked
// files to the Trash and needs confirmation too. Git never prompts in the background (no hidden password
// dialogs): credentials come from your existing git setup.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseDiff, reviewDiff } from '@shared/engineering/review'
import type { GitBranch, GitCommit, GitReview, GitStatus } from '@shared/devcentre'
import { devEnv } from './env'
import { isSensitive, within } from './files'

export function git(root: string, args: string[], o: { timeoutMs?: number; network?: boolean } = {}): Promise<string> {
  return new Promise((ok, fail) =>
    execFile('git', ['-C', root, '-c', 'core.quotepath=off', '-c', 'color.ui=false', ...args], { maxBuffer: 64 * 1024 * 1024, timeout: o.timeoutMs ?? (o.network ? 120_000 : 30_000), env: devEnv({ GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never' }) }, (e, out, err) =>
      e ? fail(new Error((err || e.message).trim().split('\n').slice(-6).join('\n'))) : ok(out)
    )
  )
}

export async function isRepo(root: string): Promise<boolean> {
  return git(root, ['rev-parse', '--is-inside-work-tree']).then((o) => o.trim() === 'true', () => false)
}

export async function status(root: string): Promise<GitStatus> {
  if (!(await isRepo(root))) return { repo: false, branch: null, upstream: null, ahead: 0, behind: 0, files: [], merging: false, detached: false }
  const out = await git(root, ['status', '--porcelain=v1', '-z', '-b', '--untracked-files=all'])
  const parts = out.split('\0')
  const s: GitStatus = { repo: true, branch: null, upstream: null, ahead: 0, behind: 0, files: [], merging: false, detached: false }
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (!p) continue
    if (p.startsWith('## ')) {
      const h = p.slice(3)
      const m = h.match(/^(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/)
      const name = m?.[1] ?? h
      s.detached = name.startsWith('HEAD (no branch)')
      s.branch = s.detached ? null : name.replace(/^No commits yet on /, '')
      s.upstream = m?.[2] ?? null
      s.ahead = Number(m?.[3]?.match(/ahead (\d+)/)?.[1] ?? 0)
      s.behind = Number(m?.[3]?.match(/behind (\d+)/)?.[1] ?? 0)
      continue
    }
    const x = p[0]
    const y = p[1]
    const path = p.slice(3)
    const f = { path, x, y, conflict: x === 'U' || y === 'U' || (x === 'A' && y === 'A') || (x === 'D' && y === 'D') } as GitStatus['files'][number]
    if (x === 'R' || x === 'C') f.from = parts[++i]
    s.files.push(f)
  }
  const gitDir = (await git(root, ['rev-parse', '--git-dir'])).trim()
  s.merging = existsSync(join(root, gitDir, 'MERGE_HEAD')) || existsSync(join(gitDir, 'MERGE_HEAD'))
  return s
}

const paths = (root: string, ps: string[]) => ps.map((p) => (within(root, p), p))

export const stage = (root: string, ps: string[]) => git(root, ['add', '--', ...paths(root, ps)])
export async function unstage(root: string, ps: string[]): Promise<void> {
  const hasHead = await git(root, ['rev-parse', '--verify', 'HEAD']).then(() => true, () => false)
  await git(root, hasHead ? ['restore', '--staged', '--', ...paths(root, ps)] : ['rm', '--cached', '-q', '--', ...paths(root, ps)])
}

/** Discard working changes (you confirmed). Tracked files are restored from the index; untracked files go to the Trash. */
export async function discard(root: string, ps: string[], trashItem: (abs: string) => Promise<void>): Promise<void> {
  const st = await status(root)
  for (const p of paths(root, ps)) {
    const f = st.files.find((x) => x.path === p)
    if (!f) continue
    if (f.x === '?') await trashItem(within(root, p))
    else await git(root, ['restore', '--worktree', '--', p])
  }
}

export async function commit(root: string, message: string, o: { amend?: boolean; all?: boolean } = {}): Promise<string> {
  if (!message.trim() && !o.amend) throw new Error('Write a commit message first.')
  if (o.all) await git(root, ['add', '-A'])
  const args = ['commit', '-m', message.trim()]
  if (o.amend) args.push('--amend')
  if (o.amend && !message.trim()) args.splice(1, 2, '--no-edit')
  await git(root, args)
  return (await git(root, ['rev-parse', '--short', 'HEAD'])).trim()
}

export async function branches(root: string): Promise<GitBranch[]> {
  const out = await git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(HEAD)%09%(upstream:short)%09%(committerdate:relative)', 'refs/heads', 'refs/remotes'])
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [ref, head, upstream, when] = l.split('\t')
      const remote = ref.startsWith('refs/remotes/')
      return { name: ref.replace(/^refs\/(heads|remotes)\//, ''), current: head === '*', remote, upstream: upstream ?? '', when: when ?? '' }
    })
    .filter((b) => !b.name.endsWith('/HEAD'))
}

const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)[\w./-]{1,200}(?<![./])$/
export async function checkout(root: string, name: string, create = false, from?: string): Promise<void> {
  if (!BRANCH.test(name)) throw new Error('That is not a valid branch name.')
  if (create) await git(root, ['switch', '-c', name, ...(from ? [from] : [])])
  else {
    const local = await git(root, ['rev-parse', '--verify', `refs/heads/${name}`]).then(() => true, () => false)
    // A remote branch ("origin/feature") becomes a local tracking branch.
    await git(root, local ? ['switch', name] : ['switch', '--track', name])
  }
}

export async function merge(root: string, name: string): Promise<{ ok: boolean; conflicts: string[]; message: string }> {
  if (!BRANCH.test(name)) throw new Error('That is not a valid branch name.')
  try {
    const out = await git(root, ['merge', '--no-edit', name])
    return { ok: true, conflicts: [], message: out.trim().split('\n').slice(-2).join('\n') }
  } catch (e) {
    const st = await status(root)
    const conflicts = st.files.filter((f) => f.conflict).map((f) => f.path)
    if (conflicts.length) return { ok: false, conflicts, message: `Merge stopped with ${conflicts.length} conflict(s). Resolve them, stage the files and commit — or abort the merge.` }
    throw e
  }
}
export const abortMerge = (root: string) => git(root, ['merge', '--abort'])

export async function log(root: string, n = 100, path?: string): Promise<GitCommit[]> {
  const out = await git(root, ['log', `-n${Math.min(500, n)}`, '--format=%H%x09%h%x09%an%x09%ar%x09%s', ...(path ? ['--', path] : [])]).catch(() => '')
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash, short, author, when, ...s] = l.split('\t')
      return { hash, short, author, when, subject: s.join('\t') }
    })
}

export const showCommit = (root: string, hash: string) => {
  if (!/^[0-9a-f]{4,64}$/i.test(hash)) throw new Error('Not a commit hash.')
  return git(root, ['show', '--stat', '--patch', '--format=%H%n%an <%ae>%n%ad%n%n%B', hash])
}

/** The two sides of a file for the diff viewer: index vs working tree, or HEAD vs index when staged. */
export async function versions(root: string, path: string, staged: boolean): Promise<{ original: string; modified: string }> {
  within(root, path)
  const show = (spec: string) => git(root, ['show', spec]).catch(() => '')
  if (staged) return { original: await show(`HEAD:${path}`), modified: await show(`:${path}`) }
  const abs = within(root, path)
  const modified = existsSync(abs) ? readFileSync(abs, 'utf8') : ''
  const indexed = await git(root, ['ls-files', '--stage', '--', path]).catch(() => '')
  return { original: indexed.trim() ? await show(`:${path}`) : '', modified }
}

export const pull = (root: string) => git(root, ['pull', '--ff-only'], { network: true })
export const fetch = (root: string) => git(root, ['fetch', '--prune'], { network: true })

/** Push the current branch (never forced). Only called after you confirmed in the window. */
export async function push(root: string): Promise<string> {
  const st = await status(root)
  if (!st.branch) throw new Error('Not on a branch (detached HEAD).')
  const remotes = (await git(root, ['remote'])).split('\n').filter(Boolean)
  if (!remotes.length) throw new Error('This repository has no remote to push to.')
  const remote = st.upstream?.split('/')[0] ?? (remotes.includes('origin') ? 'origin' : remotes[0])
  const out = await git(root, st.upstream ? ['push', remote, st.branch] : ['push', '-u', remote, st.branch], { network: true })
  return out.trim() || `Pushed ${st.branch} to ${remote}.`
}

const DEBUG_LINE = /^\+(?!\+\+).*(\bconsole\.(log|debug)\(|\bdebugger\b|\bprint\((?!.*file=)|\bfmt\.Println\(|\bdbg!\(|\.only\(|\bfdescribe\(|\bfit\()/
const CONFLICT_MARK = /^\+(<{7}|={7}|>{7})( |$)/

/** Pre-commit review of what is staged (no AI): a summary, a commit message suggestion, and the static
 *  review rules plus checks for accidental changes — sensitive files, leftover debugging, conflict markers,
 *  focused tests, very large files, lockfile changes without their manifest. */
export async function review(root: string): Promise<GitReview> {
  const numstat = await git(root, ['diff', '--cached', '--numstat', '-z'])
  const files: GitReview['files'] = []
  for (const row of numstat.split('\0').filter(Boolean)) {
    const [a, r, ...p] = row.split('\t')
    if (p.join('\t')) files.push({ path: p.join('\t'), added: Number(a) || 0, removed: Number(r) || 0 })
  }
  const patch = await git(root, ['diff', '--cached', '-U3'])
  const findings: GitReview['findings'] = reviewDiff(parseDiff(patch)).map((f) => ({ severity: f.severity, file: f.file, line: f.line, message: f.message, recommendation: f.recommendation }))
  let file = ''
  let line = 0
  for (const l of patch.split('\n')) {
    if (l.startsWith('+++ ')) file = l.slice(6)
    else if (l.startsWith('@@')) line = Number(l.match(/\+(\d+)/)?.[1] ?? 0) - 1
    else if (l.startsWith('+')) {
      line++
      if (CONFLICT_MARK.test(l)) findings.push({ severity: 'high', file, line, message: 'Unresolved merge-conflict marker.', recommendation: 'Resolve the conflict before committing.' })
      else if (DEBUG_LINE.test(l)) findings.push({ severity: 'low', file, line, message: `Leftover debugging or focused test: ${l.slice(1).trim().slice(0, 80)}`, recommendation: 'Remove it unless it is intentional.' })
    } else if (!l.startsWith('-')) line++
  }
  for (const f of files) {
    if (isSensitive(f.path)) findings.push({ severity: 'critical', file: f.path, line: null, message: 'A credentials or key file is staged.', recommendation: 'Unstage it and add it to .gitignore — never commit secrets.' })
    if (f.added > 3000) findings.push({ severity: 'medium', file: f.path, line: null, message: `Very large change (${f.added} lines added) — generated or accidental?`, recommendation: 'Check it should be committed.' })
  }
  const names = files.map((f) => f.path)
  for (const [lock, manifest] of [['package-lock.json', 'package.json'], ['yarn.lock', 'package.json'], ['pnpm-lock.yaml', 'package.json'], ['Cargo.lock', 'Cargo.toml'], ['poetry.lock', 'pyproject.toml']])
    if (names.some((n) => n.endsWith(lock)) && !names.some((n) => n.endsWith(manifest))) findings.push({ severity: 'info', file: lock, line: null, message: `${lock} changed without ${manifest}.`, recommendation: 'Fine after an install or update; otherwise it may be accidental.' })
  const added = files.reduce((a, f) => a + f.added, 0)
  const removed = files.reduce((a, f) => a + f.removed, 0)
  const dirs = [...new Set(names.map((n) => n.split('/').slice(0, -1).join('/') || '.'))]
  const summary = files.length ? `${files.length} file${files.length === 1 ? '' : 's'} (+${added} −${removed}) in ${dirs.slice(0, 4).join(', ')}${dirs.length > 4 ? ` and ${dirs.length - 4} more` : ''}.` : 'Nothing is staged.'
  const verb = files.every((f) => f.removed === 0 && f.added > 0) && files.length && (await Promise.all(files.map((f) => git(root, ['cat-file', '-e', `HEAD:${f.path}`]).then(() => false, () => true)))).every(Boolean) ? 'Add' : files.every((f) => f.added === 0) ? 'Remove' : 'Update'
  const subject = files.length === 1 ? `${verb} ${files[0].path.split('/').pop()}` : `${verb} ${dirs.length === 1 ? dirs[0] : `${files.length} files`}`
  return { files, added, removed, summary, findings: findings.sort((a, b) => sev(b.severity) - sev(a.severity)), suggestedMessage: files.length ? subject : '' }
}
const sev = (s: string) => ['info', 'low', 'medium', 'high', 'critical'].indexOf(s)
