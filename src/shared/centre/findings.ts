// RESEARCH PIPELINE rules: linking a finding to the source it came from, and spotting findings that disagree.
export interface PFinding { id: number; text: string; sourceId: number | null; accepted: boolean }
const STOP = new Set('about after again also among because been before being between both could does doing during each from have having here into just more most much only other over same should some such than that their them then there these they this those through under until very were what when where which while will with would your'.split(' '))
const words = (t: string) => new Set((t.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, '')))
const claim = (t: string) => t.replace(/\s*\(“[\s\S]*”\)\s*$/, '')
/** Numbers with what they measure: "12%" and "12 years" are different things. Years on their own say when, not how much. */
const figures = (t: string) => [...claim(t).matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(%|percent|[a-z]+)?/gi)].map((m) => ({ n: Number(m[1].replace(/,/g, '')), unit: (m[2] ?? '').toLowerCase().replace('percent', '%').replace(/s$/, '') })).filter((x) => !(x.n >= 1900 && x.n <= 2100 && Number.isInteger(x.n)))
const NO = /\b(no|not|never|cannot|without|fails? to|does ?n[o']t|did ?n[o']t|is ?n[o']t|no evidence)\b/i
export interface Conflict { a: number; b: number; why: string }
/** Possible conflicts: the same subject with different figures, or one says yes and the other no. For you to judge. */
export function conflicts(fs: PFinding[]): Conflict[] {
  const x = fs.slice(0, 80).map((f) => ({ f, w: words(claim(f.text)), n: figures(f.text), no: NO.test(claim(f.text)) })), out: Conflict[] = []
  for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) {
    const a = x[i], b = x[j], small = Math.min(a.w.size, b.w.size)
    if (small < 3) continue
    const share = [...a.w].filter((w) => b.w.has(w)).length / small
    if (share < 0.6) continue
    const diff = a.n.flatMap((p) => b.n.filter((q) => q.unit === p.unit && p.unit && Math.abs(p.n - q.n) / Math.max(Math.abs(p.n), Math.abs(q.n), 1e-9) > 0.1).map((q) => [p, q] as const))[0]
    const agree = a.n.some((p) => b.n.some((q) => q.unit === p.unit && q.n === p.n))
    if (diff && !agree) out.push({ a: a.f.id, b: b.f.id, why: `Different figures: ${diff[0].n}${diff[0].unit === '%' ? '%' : ` ${diff[0].unit}`} and ${diff[1].n}${diff[1].unit === '%' ? '%' : ` ${diff[1].unit}`}` })
    else if (a.no !== b.no && share >= 0.7) out.push({ a: a.f.id, b: b.f.id, why: 'One says yes, the other says no' })
  }
  return out.slice(0, 20)
}
/** The number of the source a quoted passage points to: the first [n] at or after the quote, before the next line. */
export function citedAfter(report: string, quote: string): number | null {
  const flat = (t: string) => t.replace(/\s+/g, ' ')
  const r = flat(report.replace(/\n+/g, ' ¶ ')), q = flat(quote).trim()
  let i = r.toLowerCase().indexOf(q.toLowerCase())
  let len = q.length
  if (i < 0) { const head = q.split(' ').slice(0, 6).join(' ').toLowerCase(); i = head.length > 15 ? r.toLowerCase().indexOf(head) : -1; len = 0 }
  if (i < 0) return null
  const inside = /\[(\d{1,2})\]/.exec(r.slice(i, i + len))
  if (inside) return Number(inside[1])
  const m = /\[(\d{1,2})\]/.exec(r.slice(i + len).split('¶')[0].slice(0, 300))
  return m ? Number(m[1]) : null
}
