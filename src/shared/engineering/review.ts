// Code review without AI: rules applied to the lines a change adds (from a unified git diff), plus
// stack-trace parsing for debugging and test-output parsing for the testing dashboard.

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical'

export interface Finding {
  severity: Severity
  rule: string
  file: string
  line: number | null
  message: string
  recommendation: string
}

export interface DiffFile {
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  added: { line: number; text: string }[]
  removed: number
}

/** Parse `git diff --unified=0` (or any unified diff) into per-file added lines with new line numbers. */
export function parseDiff(diff: string): DiffFile[] {
  const out: DiffFile[] = []
  let cur: DiffFile | null = null
  let line = 0
  for (const l of diff.split('\n')) {
    const h = l.match(/^diff --git a\/(.+?) b\/(.+)$/)
    if (h) {
      cur = { path: h[2], status: 'modified', added: [], removed: 0 }
      out.push(cur)
      continue
    }
    if (!cur) continue
    if (l.startsWith('new file mode')) cur.status = 'added'
    else if (l.startsWith('deleted file mode')) cur.status = 'deleted'
    else if (l.startsWith('rename from')) cur.status = 'renamed'
    else if (l.startsWith('@@')) {
      const m = l.match(/\+(\d+)(?:,\d+)?/)
      line = m ? Number(m[1]) : 0
    } else if (l.startsWith('+') && !l.startsWith('+++')) cur.added.push({ line: line++, text: l.slice(1) })
    else if (l.startsWith('-') && !l.startsWith('---')) cur.removed++
    else if (!l.startsWith('\\')) line++
  }
  return out
}

const SECRET: [RegExp, string][] = [
  [/AKIA[0-9A-Z]{16}/, 'AWS access key'],
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, 'private key'],
  [/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abp]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{35})\b/, 'API token'],
  [/\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i, 'hard-coded credential']
]

const RULES: { rule: string; re: RegExp; severity: Severity; message: string; recommendation: string; langs?: RegExp }[] = [
  { rule: 'eval', re: /\beval\s*\(|new Function\s*\(/, severity: 'high', message: 'Dynamic code execution (eval / new Function).', recommendation: 'Avoid executing strings as code; parse data explicitly.' },
  { rule: 'shell-injection', re: /\b(exec|execSync|spawn)\s*\(\s*[`'"][^`'"]*\$\{|child_process.*shell:\s*true|os\.system\(|subprocess\.\w+\([^)]*shell\s*=\s*True/, severity: 'high', message: 'Shell command built from interpolated values.', recommendation: 'Use execFile/spawn with an argument array and no shell; validate inputs.' },
  { rule: 'sql-concat', re: /(SELECT|INSERT|UPDATE|DELETE)\b[^;'"`]*['"`]\s*\+\s*\w|`\s*(SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{/i, severity: 'high', message: 'SQL built by string concatenation/interpolation.', recommendation: 'Use parameterised queries (placeholders).' },
  { rule: 'xss', re: /dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\(/, severity: 'medium', message: 'Raw HTML insertion.', recommendation: 'Render text, or sanitise HTML from trusted sources only.' },
  { rule: 'tls-off', re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED|verify\s*=\s*False/, severity: 'high', message: 'TLS certificate verification disabled.', recommendation: 'Keep certificate verification on.' },
  { rule: 'weak-hash', re: /createHash\(\s*['"](md5|sha1)['"]\)|hashlib\.(md5|sha1)\(/, severity: 'low', message: 'Weak hash algorithm.', recommendation: 'Use SHA-256 or better where security matters.' },
  { rule: 'empty-catch', re: /catch\s*(\([^)]*\))?\s*\{\s*\}|except\s*:\s*pass\b/, severity: 'medium', message: 'Error silently swallowed.', recommendation: 'Handle the error, log it, or comment why it is safe to ignore.' },
  { rule: 'debug-log', re: /^\s*console\.(log|debug)\(|^\s*print\(\s*['"]debug/i, severity: 'info', message: 'Debug logging left in.', recommendation: 'Remove or use the project logger.' },
  { rule: 'any-type', re: /:\s*any\b|as\s+any\b/, severity: 'info', message: 'Untyped value (any).', recommendation: 'Prefer a precise type or unknown with a check.', langs: /\.tsx?$/ },
  { rule: 'todo-added', re: /\b(TODO|FIXME|HACK)\b/, severity: 'info', message: 'New unfinished-work marker.', recommendation: 'Track it as a task or finish it before merging.' },
  { rule: 'cors-wildcard', re: /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*/, severity: 'medium', message: 'CORS allows any origin.', recommendation: 'Restrict allowed origins.' },
  { rule: 'http-url', re: /['"]http:\/\/(?!localhost|127\.0\.0\.1)[a-z]/i, severity: 'low', message: 'Plain-HTTP URL.', recommendation: 'Use HTTPS.' }
]

/** Static review of a change (added lines only, so pre-existing issues are not blamed on it). */
export function reviewDiff(files: DiffFile[]): Finding[] {
  const out: Finding[] = []
  for (const f of files) {
    if (f.status === 'deleted') continue
    const isTest = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\./.test(f.path)
    for (const a of f.added) {
      // One finding per line even when several secret patterns match it.
      const secret = SECRET.find(([re]) => re.test(a.text))
      for (const [, what] of secret ? [secret] : [])
        if (!/process\.env|import\.meta\.env|example|placeholder|xxxx/i.test(a.text)) out.push({ severity: 'critical', rule: 'exposed-secret', file: f.path, line: a.line, message: `Possible ${what} committed in code.`, recommendation: 'Remove it, rotate the credential, and load it from secure storage or the environment.' })
      for (const r of RULES) {
        if (r.langs && !r.langs.test(f.path)) continue
        if (isTest && (r.rule === 'debug-log' || r.rule === 'any-type' || r.rule === 'eval')) continue
        if (r.re.test(a.text)) out.push({ severity: r.severity, rule: r.rule, file: f.path, line: a.line, message: r.message, recommendation: r.recommendation })
      }
    }
    // Long additions in one file without tests nearby.
    if (f.added.length > 300) out.push({ severity: 'low', rule: 'large-change', file: f.path, line: null, message: `${f.added.length} lines added in one file.`, recommendation: 'Consider splitting it into smaller modules.' })
    if (/(^|\/)\.env(\.|$)/.test(f.path)) out.push({ severity: 'critical', rule: 'env-file', file: f.path, line: null, message: 'An environment file is part of the change.', recommendation: 'Never commit .env files; add them to .gitignore.' })
  }
  const code = files.filter((f) => f.status !== 'deleted' && /\.(tsx?|jsx?|py|go)$/.test(f.path) && !/(^|\/)(tests?|__tests__)\/|\.(test|spec)\./.test(f.path))
  const tests = files.filter((f) => /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.|test_.*\.py$/.test(f.path))
  if (code.some((f) => f.added.length > 20) && !tests.length) out.push({ severity: 'low', rule: 'no-tests', file: code[0].path, line: null, message: 'Code changed without accompanying tests.', recommendation: 'Add or update tests that cover the change.' })
  const order: Severity[] = ['critical', 'high', 'medium', 'low', 'info']
  return out.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity))
}

// ---------------- debugging ----------------

export interface Frame {
  fn: string | null
  file: string
  line: number
  col: number | null
}

/** Frames from Node/V8, Python and Go stack traces. */
export function parseStack(text: string): { error: string; frames: Frame[] } {
  const lines = text.split('\n')
  const error = lines.find((l) => /\b(Error|Exception|panic|Traceback|TypeError|ReferenceError|SyntaxError|AssertionError)\b/.test(l))?.trim() ?? lines.find((l) => l.trim())?.trim() ?? ''
  const frames: Frame[] = []
  for (const l of lines) {
    let m = l.match(/^\s*at\s+(?:(.+?)\s+\()?(?:file:\/\/)?([^()\s]+?):(\d+):(\d+)\)?\s*$/)
    if (m) {
      frames.push({ fn: m[1] ?? null, file: m[2], line: Number(m[3]), col: Number(m[4]) })
      continue
    }
    m = l.match(/^\s*File "([^"]+)", line (\d+)(?:, in (.+))?/)
    if (m) {
      frames.push({ fn: m[3] ?? null, file: m[1], line: Number(m[2]), col: null })
      continue
    }
    m = l.match(/^\s*([^\s]+\.go):(\d+)/)
    if (m) frames.push({ fn: null, file: m[1], line: Number(m[2]), col: null })
    m = l.match(/^\s*❯\s+([^\s:]+):(\d+):(\d+)/)
    if (m) frames.push({ fn: null, file: m[1], line: Number(m[2]), col: Number(m[3]) })
  }
  // Python prints the innermost frame last; V8 first. Put the innermost first for both.
  if (/Traceback/.test(text)) frames.reverse()
  return { error, frames }
}

/** Map an absolute or odd path from a trace to a repository file. */
export function frameToRepo(file: string, root: string, files: Set<string>): string | null {
  const clean = file.replace(/^file:\/\//, '').replace(/\?.*$/, '')
  if (clean.startsWith(root + '/')) {
    const rel = clean.slice(root.length + 1)
    if (files.has(rel)) return rel
  }
  if (files.has(clean)) return clean
  // Built output (out/, dist/) or partial paths: match by the longest suffix.
  const parts = clean.split('/')
  for (let i = 0; i < parts.length - 1; i++) {
    const tail = parts.slice(i).join('/')
    if (files.has(tail)) return tail
  }
  return null
}

// ---------------- tests ----------------

export interface TestSummary {
  runner: string
  passed: number
  failed: number
  skipped: number
  failures: { name: string; message: string }[]
  ok: boolean
}

/** Summaries from Vitest/Jest/pytest/go test output (counts are read, never assumed). */
export function parseTestOutput(out: string, exitCode: number | null): TestSummary {
  const s: TestSummary = { runner: 'unknown', passed: 0, failed: 0, skipped: 0, failures: [], ok: false }
  const clean = out.replace(/\x1b\[[0-9;]*m/g, '')
  let m: RegExpMatchArray | null
  const count = (line: string, word: string) => Number(line.match(new RegExp(`(\\d+)\\s+${word}`))?.[1] ?? 0)
  if ((m = clean.match(/^\s*Tests\s+(\d+\s+(?:failed|passed|skipped|todo)[^\n]*)$/m))) {
    s.runner = 'vitest'
    s.failed = count(m[1], 'failed')
    s.passed = count(m[1], 'passed')
    s.skipped = count(m[1], 'skipped') + count(m[1], 'todo')
    for (const f of clean.matchAll(/(?:FAIL|×)\s+(.+?)\n(?:[\s\S]{0,300}?)(AssertionError[^\n]*|Error[^\n]*)/g)) s.failures.push({ name: f[1].trim().slice(0, 200), message: f[2].trim().slice(0, 300) })
  } else if ((m = clean.match(/Tests:\s+(?:(\d+)\s+failed,\s*)?(?:(\d+)\s+skipped,\s*)?(?:(\d+)\s+passed)?/))) {
    s.runner = 'jest'
    s.failed = Number(m[1] ?? 0)
    s.skipped = Number(m[2] ?? 0)
    s.passed = Number(m[3] ?? 0)
  } else if ((m = clean.match(/=+\s+(?:(\d+)\s+failed,?\s*)?(?:(\d+)\s+passed)?(?:,?\s*(\d+)\s+skipped)?.*in [\d.]+s/))) {
    s.runner = 'pytest'
    s.failed = Number(m[1] ?? 0)
    s.passed = Number(m[2] ?? 0)
    s.skipped = Number(m[3] ?? 0)
    for (const f of clean.matchAll(/^FAILED\s+(\S+)(?:\s+-\s+(.*))?$/gm)) s.failures.push({ name: f[1], message: (f[2] ?? '').slice(0, 300) })
  } else if ((m = clean.match(/^[ℹ#]\s+pass\s+(\d+)$/m))) {
    // node:test (spec reporter "ℹ pass 3", TAP reporter "# pass 3")
    s.runner = 'node:test'
    s.passed = Number(m[1])
    s.failed = Number(clean.match(/^[ℹ#]\s+fail\s+(\d+)$/m)?.[1] ?? 0)
    s.skipped = Number(clean.match(/^[ℹ#]\s+skipped\s+(\d+)$/m)?.[1] ?? 0) + Number(clean.match(/^[ℹ#]\s+todo\s+(\d+)$/m)?.[1] ?? 0)
    const seen = new Set<string>()
    // node prints each failure twice; the copy under "failing tests:" carries the details.
    const detail = clean.includes('✖ failing tests:') ? clean.slice(clean.indexOf('✖ failing tests:')) : clean
    for (const f of detail.matchAll(/^\s*✖\s+(.+?)\s+\([\d.]+m?s\)\n([\s\S]{0,400}?)(?:\n\s*\n|$)/gm)) {
      const name = f[1].trim()
      if (seen.has(name) || /^failing tests:?$/i.test(name)) continue
      seen.add(name)
      s.failures.push({ name: name.slice(0, 200), message: (f[2].match(/(AssertionError[^\n]*|Error[^\n]*|expected[^\n]*)/i)?.[1] ?? f[2].trim().split('\n')[0] ?? '').trim().slice(0, 300) })
    }
  } else if ((m = clean.match(/^\s*(\d+)\s+passing\b/m))) {
    s.runner = 'mocha'
    s.passed = Number(m[1])
    s.failed = Number(clean.match(/^\s*(\d+)\s+failing\b/m)?.[1] ?? 0)
    s.skipped = Number(clean.match(/^\s*(\d+)\s+pending\b/m)?.[1] ?? 0)
  } else if (/^(ok|FAIL|---)\s/m.test(clean)) {
    s.runner = 'go'
    s.passed = (clean.match(/^--- PASS/gm) ?? []).length || (clean.match(/^ok\s/gm) ?? []).length
    s.failed = (clean.match(/^--- FAIL/gm) ?? []).length
  }
  s.ok = exitCode === 0 && s.failed === 0 && s.passed + s.skipped > 0
  // No recognisable summary: say so rather than reporting "0 passed, 0 failed" as if tests ran.
  if (s.runner === 'unknown' && exitCode !== 0) s.failures.push({ name: 'Test command failed before reporting results', message: clean.split('\n').filter((l) => /error|Error|cannot|not found|ERR_/.test(l)).slice(0, 6).join('\n').slice(0, 1200) || `exit code ${exitCode}` })
  return s
}
