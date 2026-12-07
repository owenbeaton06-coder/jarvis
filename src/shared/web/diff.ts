// Website monitoring: turn a page into comparable text blocks, diff two versions, and describe the
// change in plain words. Deterministic (no AI): the same two versions always give the same result.

/** HTML → readable text blocks (scripts, styles, navigation chrome and markup removed). */
export function htmlToBlocks(html: string): string[] {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|iframe|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(nav|footer)\b[\s\S]*?<\/\1>/gi, ' ')
  s = s.replace(/<\/?(p|div|section|article|main|header|h[1-6]|li|ul|ol|tr|table|br|hr|pre|blockquote|dd|dt|figcaption|caption)\b[^>]*>/gi, '\n').replace(/<\/?(td|th)\b[^>]*>/gi, ' | ')
  s = s.replace(/<[^>]+>/g, ' ')
  return textToBlocks(decodeEntities(s))
}

export function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', euro: '€', pound: '£' }
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return named[e.toLowerCase()] ?? m
  })
}

/** Plain text → normalized, de-duplicated blocks (one per line/paragraph). */
export function textToBlocks(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of text.split(/\n+/)) {
    const b = raw.replace(/\s*\|\s*(\|\s*)+/g, ' | ').replace(/[ \t ]+/g, ' ').replace(/^\s*\|\s*|\s*\|\s*$/g, '').trim()
    if (b.length < 2 || seen.has(b)) continue
    seen.add(b)
    out.push(b)
  }
  return out
}

export interface BlockDiff {
  added: string[]
  removed: string[]
  unchanged: number
}

/** Line-level diff by longest common subsequence (bounded so huge pages stay fast). */
export function diffBlocks(before: string[], after: string[]): BlockDiff {
  const a = before.slice(0, 3000)
  const b = after.slice(0, 3000)
  // Cheap path when most blocks are shared: set difference keeps order and is O(n).
  if (a.length * b.length > 1_500_000) {
    const sa = new Set(a)
    const sb = new Set(b)
    return { added: b.filter((x) => !sa.has(x)), removed: a.filter((x) => !sb.has(x)), unchanged: b.filter((x) => sa.has(x)).length }
  }
  const n = a.length
  const m = b.length
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const added: string[] = []
  const removed: string[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) removed.push(a[i++])
    else added.push(b[j++])
  }
  while (i < n) removed.push(a[i++])
  while (j < m) added.push(b[j++])
  return { added, removed, unchanged: dp[0][0] }
}

/** Blocks that change on every visit without meaning anything (clocks, "x minutes ago", counters). */
const VOLATILE = /^(?:[\d\s:.,/-]+(?:am|pm)?|updated? .{0,30}ago|\d+\s+(?:seconds?|minutes?|hours?)\s+ago|last (?:updated|modified)[: ].{0,40}|©.{0,60}|\d+ (?:views?|online|watching|comments?))$/i
const MONEY = /(?:[$€£¥]|\b(?:CAD|USD|EUR|GBP)\s?)\s?\d[\d,]*(?:\.\d{1,2})?/gi

export interface ChangeSummary {
  changed: boolean
  significant: boolean
  summary: string
  added: string[]
  removed: string[]
  prices: { before: string; after: string }[]
}

/** Describe what changed between two versions of a page. */
export function describeChange(before: string[], after: string[]): ChangeSummary {
  const d = diffBlocks(before, after)
  const meaningful = (x: string) => !VOLATILE.test(x.trim())
  const added = d.added.filter(meaningful)
  const removed = d.removed.filter(meaningful)
  const changed = d.added.length + d.removed.length > 0
  // Price changes: a money amount present before and a different one after, in otherwise similar text.
  const prices: { before: string; after: string }[] = []
  for (const r of removed) {
    const rm = r.match(MONEY)
    if (!rm) continue
    const skeleton = r.replace(MONEY, '#').toLowerCase()
    const twin = added.find((a) => a.replace(MONEY, '#').toLowerCase() === skeleton)
    const am = twin?.match(MONEY)
    if (am && am.join() !== rm.join()) prices.push({ before: rm.join(', '), after: am.join(', ') })
  }
  const chars = [...added, ...removed].reduce((s, x) => s + x.length, 0)
  const significant = prices.length > 0 || added.length + removed.length >= 3 || chars >= 80
  if (!changed) return { changed: false, significant: false, summary: 'No change since the last check.', added: [], removed: [], prices: [] }
  if (!added.length && !removed.length) return { changed: true, significant: false, summary: 'Only timestamps or counters changed.', added: [], removed: [], prices: [] }
  const parts: string[] = []
  if (prices.length) parts.push(`Price changed: ${prices.map((p) => `${p.before} → ${p.after}`).join('; ')}.`)
  if (added.length) parts.push(`${added.length} new passage${added.length === 1 ? '' : 's'}${added[0] ? `, e.g. “${clip(added[0], 140)}”` : ''}.`)
  if (removed.length) parts.push(`${removed.length} passage${removed.length === 1 ? '' : 's'} removed${removed[0] ? `, e.g. “${clip(removed[0], 100)}”` : ''}.`)
  return { changed: true, significant, summary: parts.join(' '), added: added.slice(0, 40), removed: removed.slice(0, 40), prices }
}

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** Minimal robots.txt check for one path and our user agent (falls back to the * group). */
export function robotsAllows(robots: string, path: string, agent = 'jarvis'): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = []
  let cur: (typeof groups)[number] | null = null
  let lastWasAgent = false
  for (const line of robots.split(/\r?\n/)) {
    const m = line.replace(/#.*/, '').trim().match(/^([a-z-]+)\s*:\s*(.*)$/i)
    if (!m) continue
    const k = m[1].toLowerCase()
    const v = m[2].trim()
    if (k === 'user-agent') {
      if (!cur || !lastWasAgent) groups.push((cur = { agents: [], rules: [] }))
      cur.agents.push(v.toLowerCase())
      lastWasAgent = true
    } else {
      lastWasAgent = false
      if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', path: v })
    }
  }
  const pick = groups.find((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a))) ?? groups.find((g) => g.agents.includes('*'))
  if (!pick) return true
  let best: { allow: boolean; len: number } | null = null
  for (const r of pick.rules) {
    if (!r.path) continue // "Disallow:" (empty) allows everything
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'))
    if (re.test(path) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length }
  }
  return best ? best.allow : true
}
