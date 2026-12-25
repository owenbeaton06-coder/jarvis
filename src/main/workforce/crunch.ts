// DATA WORK: reads a table (CSV, TSV or JSON) and computes the figures an agent needs. Pure arithmetic, no AI, no files,
// no network, so it can run in a worker thread and several tables can be worked on at the same time.
export interface CrunchJob { text: string; groupBy?: string; value?: string; where?: { column: string; equals: string } }
type Table = { columns: string[]; rows: string[][]; skipped: number }

function csv(text: string, sep: string): string[][] {
  const out: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c }
    else if (c === '"' && !cell) q = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); out.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); out.push(row) }
  return out.filter((r) => r.some((x) => x.trim()))
}
export function readTable(text: string): Table {
  const t = text.replace(/^\uFEFF/, '').trim()
  if (/^[[{]/.test(t)) {
    const j = JSON.parse(t) as unknown
    const list = (Array.isArray(j) ? j : (Object.values(j as object).find(Array.isArray) ?? [j])) as Record<string, unknown>[]
    const objs = list.filter((x) => x && typeof x === 'object')
    if (!objs.length) throw new Error('The JSON has no list of records.')
    const columns = [...new Set(objs.slice(0, 500).flatMap((x) => Object.keys(x)))].slice(0, 60)
    return { columns, rows: objs.map((x) => columns.map((c) => (x[c] === null || x[c] === undefined ? '' : typeof x[c] === 'object' ? JSON.stringify(x[c]) : String(x[c])))), skipped: list.length - objs.length }
  }
  const head = t.split('\n', 1)[0]
  const sep = ['\t', ';', '|', ','].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]
  if (sep[1] < 2) throw new Error('This is not a table: the first line has only one column.')
  const all = csv(t, sep[0]), columns = all[0].map((c, i) => c.trim() || `column ${i + 1}`).slice(0, 60)
  const rows = all.slice(1).filter((r) => r.length === all[0].length)
  return { columns, rows, skipped: all.length - 1 - rows.length }
}
/** "$1,234.50", "12%", "(300)" are numbers; "2026-01-02" is not. */
export function num(s: string): number | null {
  const t = s.trim()
  if (!/^\(?-?[$€£]?\s?-?\d[\d,]*(\.\d+)?\s?%?\)?$/.test(t) && !/^-?\d+(\.\d+)?e[+-]?\d+$/i.test(t)) return null
  const v = Number(t.replace(/[$€£,%()\s]/g, ''))
  return Number.isFinite(v) ? (t.startsWith('(') ? -v : v) : null
}
const f = (n: number) => (Math.abs(n) >= 1000 ? Math.round(n * 100) / 100 : Number(n.toPrecision(6))).toString()
export function stats(xs: number[]): { n: number; sum: number; mean: number; median: number; min: number; max: number; sd: number } {
  const s = [...xs].sort((a, b) => a - b), n = s.length, sum = s.reduce((t, x) => t + x, 0), mean = sum / n
  return { n, sum, mean, median: n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2, min: s[0], max: s[n - 1], sd: n > 1 ? Math.sqrt(s.reduce((t, x) => t + (x - mean) ** 2, 0) / (n - 1)) : 0 }
}
export function crunch(j: CrunchJob): string {
  const t = readTable(j.text)
  const col = (name: string) => { const i = t.columns.findIndex((c) => c.toLowerCase() === name.trim().toLowerCase()); if (i < 0) throw new Error(`There is no column “${name}”. Columns: ${t.columns.join(', ')}.`); return i }
  let rows = t.rows
  if (j.where) { const i = col(j.where.column), v = j.where.equals.trim().toLowerCase(); rows = rows.filter((r) => r[i].trim().toLowerCase() === v) }
  const out = [`${rows.length} rows${j.where ? ` where ${j.where.column} is “${j.where.equals}” (of ${t.rows.length})` : ''}, ${t.columns.length} columns.${t.skipped ? ` ${t.skipped} rows were left out because they do not fit the header.` : ''}`]
  if (!rows.length) return out[0]
  const cols = t.columns.map((name, i) => {
    const full = rows.map((r) => r[i]).filter((x) => x.trim()), ns = full.map(num)
    return { name, i, empty: rows.length - full.length, full, nums: full.length > 0 && ns.filter((x) => x !== null).length / full.length >= 0.9 ? ns.filter((x): x is number => x !== null) : null }
  })
  if (j.groupBy) {
    const g = col(j.groupBy), v = j.value ? cols[col(j.value)] : cols.find((c) => c.nums && c.i !== g)
    if (j.value && !v?.nums) throw new Error(`“${j.value}” does not contain numbers.`)
    const m = new Map<string, number[]>(), count = new Map<string, number>()
    for (const r of rows) { const k = r[g].trim() || '(empty)', n = v ? num(r[v.i]) : null; count.set(k, (count.get(k) ?? 0) + 1); m.set(k, m.get(k) ?? []); if (n !== null) m.get(k)!.push(n) }
    out.push(`By ${t.columns[g]}${v ? `, ${v.name}` : ''}:`)
    const lines = [...count].map(([k, n]) => ({ k, n, s: m.get(k)!.length ? stats(m.get(k)!) : null })).sort((a, b) => (b.s?.sum ?? b.n) - (a.s?.sum ?? a.n))
    for (const x of lines.slice(0, 25)) out.push(`- ${x.k}: ${x.n} rows${x.s ? `, sum ${f(x.s.sum)}, mean ${f(x.s.mean)}, median ${f(x.s.median)}` : ''}`)
    if (lines.length > 25) out.push(`…and ${lines.length - 25} more groups.`)
    return out.join('\n')
  }
  for (const c of cols.slice(0, 25)) {
    const e = c.empty ? `, ${c.empty} empty` : ''
    if (c.nums) {
      const s = stats(c.nums), far = c.nums.filter((x) => s.sd > 0 && Math.abs(x - s.mean) > 3 * s.sd)
      out.push(`- ${c.name}: sum ${f(s.sum)}, mean ${f(s.mean)}, median ${f(s.median)}, min ${f(s.min)}, max ${f(s.max)}, standard deviation ${f(s.sd)}${e}${far.length ? `, ${far.length} far from the rest (${far.slice(0, 3).map(f).join(', ')})` : ''}`)
    } else {
      const m = new Map<string, number>()
      for (const x of c.full) m.set(x.trim(), (m.get(x.trim()) ?? 0) + 1)
      const top = [...m].sort((a, b) => b[1] - a[1]).slice(0, 4)
      out.push(`- ${c.name}: ${m.size} different values${e}${top.length && top[0][1] > 1 ? `; most common ${top.map(([k, n]) => `${k.slice(0, 40)} (${n})`).join(', ')}` : ''}`)
    }
  }
  const nums = cols.filter((c) => c.nums && c.nums.length === rows.length && c.nums.length >= 5).slice(0, 8), pairs: [string, number][] = []
  for (let a = 0; a < nums.length; a++) for (let b = a + 1; b < nums.length; b++) {
    const A = nums[a].nums!, B = nums[b].nums!, sa = stats(A), sb = stats(B)
    if (!sa.sd || !sb.sd) continue
    const r = A.reduce((s, x, i) => s + (x - sa.mean) * (B[i] - sb.mean), 0) / ((A.length - 1) * sa.sd * sb.sd)
    if (Math.abs(r) >= 0.5) pairs.push([`${nums[a].name} and ${nums[b].name}: ${r.toFixed(2)}`, Math.abs(r)])
  }
  if (pairs.length) out.push(`Move together (correlation, not proof of a cause): ${pairs.sort((x, y) => y[1] - x[1]).slice(0, 5).map((p) => p[0]).join('; ')}`)
  return out.join('\n')
}
