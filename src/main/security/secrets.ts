// Looks for keys left in code, only inside folders the user picked. The key itself never leaves this file: what
// comes out is a keyed one-way fingerprint (to recognise the same key again), where it is, and a masked hint.
import { createHmac } from 'node:crypto'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import type { Severity } from '@shared/anomaly'
import { scanText, secretSeverity } from '@shared/security'
import type { run as Run } from '../sysintel/probe'

const SKIP = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.next', '.cache', 'coverage', 'Pods', 'DerivedData', '.gradle', '.idea', 'bower_components', 'site-packages'])
const TEXT = /\.(?:[cm]?[jt]sx?|json5?|ya?ml|toml|ini|cfg|conf|properties|env|sh|zsh|bash|py|rb|go|rs|java|kts?|swift|php|cs|cpp|c|h|hpp|m|mm|sql|tf|tfvars|xml|plist|html?|vue|svelte|md|txt|csv|pem|key|gradle|dart|lua|pl|ps1|bat|ipynb|http|rest)$/i
const NAMED = /^(?:\.env.*|\.?npmrc|\.netrc|\.pypirc|\.git-credentials|id_(?:rsa|ed25519|ecdsa|dsa)|dockerfile|makefile|credentials|config)$/i
const LOCK = /(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.min\.js|\.map)$/i
const MAX = 1_000_000
export const FILE_LIMIT = 40_000

export interface Exposed { key: string; rule: string; label: string; file: string; line: number; hint: string; severity: Severity; why: string; tracked: boolean }
export interface ScanResult { found: Exposed[]; files: number; skipped: number; complete: boolean }

async function* walk(dir: string): AsyncGenerator<string | null> {
  let d
  try {
    d = await opendir(dir)
  } catch {
    yield null
    return
  }
  for await (const e of d) {
    if (e.isSymbolicLink()) continue // never follow a link out of the chosen folder
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(join(dir, e.name)) }
    else if (e.isFile() && !LOCK.test(e.name) && (TEXT.test(e.name) || NAMED.test(e.name))) yield join(dir, e.name)
  }
}
export async function scanSecrets(root: string, salt: Buffer, run: typeof Run, stop: () => boolean = () => false): Promise<ScanResult> {
  const top = await realpath(root)
  let files = 0
  let skipped = 0
  let complete = true
  const hits: (Omit<Exposed, 'severity' | 'why' | 'tracked'> & { base: Severity })[] = []
  for await (const p of walk(top)) {
    if (stop() || files >= FILE_LIMIT) { complete = false; break }
    if (p === null) { skipped++; continue }
    try {
      const s = await lstat(p)
      if (!s.isFile() || s.size > MAX || !s.size) { if (s.size > MAX) skipped++; continue }
      const f = await open(p, 'r')
      let text: string
      try { text = await f.readFile('utf8') } finally { await f.close() }
      files++
      if (text.includes('\0')) continue
      for (const h of scanText(text)) {
        const fp = createHmac('sha256', salt).update(h.raw).digest('hex').slice(0, 32)
        hits.push({ key: `secret:${fp}:${relative(top, p)}`, rule: h.rule, label: h.label, file: p, line: h.line, hint: h.hint, base: h.severity })
      }
    } catch {
      skipped++
    }
    if (files % 50 === 0) await new Promise((r) => setImmediate(r))
  }
  // Ask git where each file stands. Folders outside git answer "neither".
  const paths = [...new Set(hits.map((h) => h.file))]
  const state = new Map<string, { tracked: boolean; ignored: boolean }>()
  for (const p of paths.slice(0, 500)) {
    const dir = p.slice(0, p.lastIndexOf(sep))
    const [t, i] = await Promise.all([run('/usr/bin/git', ['-C', dir, 'ls-files', '--error-unmatch', '--', p], 5000), run('/usr/bin/git', ['-C', dir, 'check-ignore', '-q', '--', p], 5000)])
    state.set(p, { tracked: t.code === 0, ignored: i.code === 0 })
  }
  const seen = new Set<string>()
  const found = hits.filter((h) => !seen.has(h.key) && seen.add(h.key)).map(({ base, ...h }) => {
    const s = state.get(h.file) ?? { tracked: false, ignored: false }
    return { ...h, tracked: s.tracked, ...secretSeverity(base, { ...s, envFile: /^\.env/.test(basename(h.file)), test: /(?:^|\/)(?:tests?|__tests__|spec|fixtures|__mocks__)\/|\.(?:test|spec)\.\w+$/i.test(relative(top, h.file)) }) }
  })
  return { found, files, skipped, complete }
}
