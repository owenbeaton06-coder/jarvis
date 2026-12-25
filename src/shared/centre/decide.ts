// STRATEGIC REASONING, the arithmetic. The AI (or you) describes options; every number shown is calculated here
// from those inputs, the same way each time, so a recommendation can always be explained and checked.
export interface Criterion { id: string; name: string; weight: number }
/** likelihood and impact: 1 (low) to 5 (high). */
export interface RiskItem { text: string; likelihood: number; impact: number; answer: string }
/** 0 (poor) to 10 (excellent): what is expected, and how bad or good it could turn out. */
export interface Score { low: number; likely: number; high: number }
export interface Option { id: string; name: string; summary: string; pros: string[]; cons: string[]; risks: RiskItem[]; opportunities: string[]; hours: number | null; cost: number | null; reversible: boolean; scores: Record<string, Score>; steps: string[] }
export interface DecisionInput { question: string; context: string; criteria: Criterion[]; options: Option[] }
export interface Ranked { id: string; name: string; value: number; worst: number; best: number; risk: number; final: number; parts: { criterion: string; weight: number; score: number; points: number }[] }
export interface Analysis { ranked: Ranked[]; pick: string | null; confidence: 'clear' | 'close' | 'too close'; robust: number; bestWorstCase: string | null; why: string[]; warnings: string[] }

const clamp = (n: unknown, lo: number, hi: number, d: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const list = (v: unknown, n: number, max = 240) => (Array.isArray(v) ? v.map((x) => text(x, max)).filter(Boolean).slice(0, n) : [])
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

/** Makes options from outside (AI or the form) safe to use. Never trusts shape or range. */
export function readOptions(raw: unknown, criteria: Criterion[]): { options: Option[]; problems: string[] } {
  const problems: string[] = []
  const seen = new Set<string>()
  const options = (Array.isArray(raw) ? raw : []).slice(0, 6).flatMap((o: Record<string, unknown>): Option[] => {
    const name = text(o?.name, 100)
    let id = slug(name)
    if (!name || !id) { problems.push('An option has no name.'); return [] }
    if (seen.has(id)) { problems.push(`“${name}” is listed twice.`); return [] }
    seen.add((id = id || `o${seen.size}`))
    const sc = (o.scores ?? {}) as Record<string, Partial<Score> | number>
    const scores: Option['scores'] = {}
    for (const c of criteria) {
      const v = Object.hasOwn(sc, c.id) ? sc[c.id] : Object.hasOwn(sc, c.name) ? sc[c.name] : undefined
      const likely = clamp(typeof v === 'number' ? v : v?.likely, 0, 10, NaN)
      if (Number.isNaN(likely)) { problems.push(`“${name}” has no score for ${c.name}; counted as 5.`); scores[c.id] = { low: 5, likely: 5, high: 5 }; continue }
      const r = typeof v === 'object' ? v : {}
      scores[c.id] = { low: Math.min(likely, clamp(r?.low, 0, 10, likely)), likely, high: Math.max(likely, clamp(r?.high, 0, 10, likely)) }
    }
    return [{ id, name, summary: text(o.summary, 500), pros: list(o.pros, 6), cons: list(o.cons, 6), opportunities: list(o.opportunities, 5), steps: list(o.steps, 8), hours: typeof o.hours === 'number' && o.hours >= 0 ? o.hours : null, cost: typeof o.cost === 'number' && o.cost >= 0 ? o.cost : null, reversible: o.reversible !== false, scores,
      risks: (Array.isArray(o.risks) ? o.risks : []).slice(0, 6).map((r: Record<string, unknown>) => ({ text: text(r?.text, 240), likelihood: Math.round(clamp(r?.likelihood, 1, 5, 3)), impact: Math.round(clamp(r?.impact, 1, 5, 3)), answer: text(r?.answer, 240) })).filter((r) => r.text) }]
  })
  return { options, problems }
}
export const readCriteria = (raw: unknown): Criterion[] => {
  const out = new Map<string, Criterion>()
  for (const c of (Array.isArray(raw) ? raw : []).slice(0, 7) as Record<string, unknown>[]) { const name = text(c?.name, 60); const id = slug(name); if (id && !out.has(id)) out.set(id, { id, name, weight: clamp(c.weight, 1, 5, 3) }) }
  return [...out.values()]
}

/** How much risk takes off, 0 to 2.5 points: the largest single risk and the average both count. */
export function riskCost(risks: RiskItem[]): number {
  if (!risks.length) return 0
  const each = risks.map((r) => (r.likelihood * r.impact) / 25)
  return 2.5 * (0.6 * Math.max(...each) + 0.4 * (each.reduce((a, b) => a + b, 0) / each.length))
}
const total = (o: Option, cs: Criterion[], key: keyof Score, w: (c: Criterion) => number = (c) => c.weight) => { const sum = cs.reduce((a, c) => a + w(c), 0); return sum ? cs.reduce((a, c) => a + w(c) * o.scores[c.id][key], 0) / sum : 0 }
const r1 = (n: number) => Math.round(n * 10) / 10

export function analyse(d: Pick<DecisionInput, 'criteria' | 'options'>): Analysis {
  const { criteria: cs, options: os } = d
  if (os.length < 2 || !cs.length) return { ranked: [], pick: null, confidence: 'too close', robust: 0, bestWorstCase: null, why: [], warnings: ['A comparison needs at least two options and one thing that matters.'] }
  const ranked = os.map((o): Ranked => {
    const risk = riskCost(o.risks), value = total(o, cs, 'likely'), sum = cs.reduce((a, c) => a + c.weight, 0)
    return { id: o.id, name: o.name, value, worst: total(o, cs, 'low') - risk, best: total(o, cs, 'high'), risk, final: value - risk, parts: cs.map((c) => ({ criterion: c.name, weight: c.weight, score: o.scores[c.id].likely, points: (c.weight * o.scores[c.id].likely) / sum })) }
  }).sort((a, b) => b.final - a.final || a.name.localeCompare(b.name))
  const top = ranked[0], next = ranked[1], gap = top.final - next.final
  // Would the answer change if you cared more or less about any one thing? Each weight is halved and raised by half.
  let same = 0, tries = 0
  for (const c of cs) for (const f of [0.5, 1.5]) {
    tries++
    const best = os.map((o) => ({ id: o.id, v: total(o, cs, 'likely', (x) => (x.id === c.id ? x.weight * f : x.weight)) - riskCost(o.risks) })).sort((a, b) => b.v - a.v)[0]
    if (best.id === top.id) same++
  }
  const robust = same / tries
  const confidence = gap < 0.3 ? 'too close' : gap < 1 || robust < 0.8 ? 'close' : 'clear'
  const safest = [...ranked].sort((a, b) => b.worst - a.worst)[0]
  const lead = top.parts.map((p) => ({ c: p.criterion, d: p.points - next.parts.find((x) => x.criterion === p.criterion)!.points })).sort((a, b) => b.d - a.d)[0]
  const opt = os.find((o) => o.id === top.id)!
  const why = [`“${top.name}” scores ${r1(top.final)} of 10 after risk; “${next.name}” scores ${r1(next.final)}.`, ...(lead.d > 0.05 ? [`Its biggest lead is on ${lead.c.toLowerCase()}.`] : []), robust === 1 ? 'It stays first when any one priority is halved or raised by half.' : `It stays first in ${Math.round(robust * 100)}% of the checks where one priority is changed.`]
  const warnings: string[] = []
  if (confidence === 'too close') warnings.push('The first two are too close to call from these numbers. Your own judgement matters more here.')
  if (safest.id !== top.id) warnings.push(`If things go badly, “${safest.name}” holds up better.`)
  if (!opt.reversible) warnings.push(`“${top.name}” is hard to undo.`)
  for (const r of opt.risks.filter((x) => x.likelihood * x.impact >= 15)) warnings.push(`Serious risk: ${r.text}${r.answer ? ` What helps: ${r.answer}` : ' Nothing is planned against it yet.'}`)
  return { ranked, pick: confidence === 'too close' ? null : top.id, confidence, robust, bestWorstCase: safest.id, why, warnings }
}

export interface Work { id: string; title: string; hours: number; value: number; due: string | null; needs?: string[] }
/** Shares out a limited number of hours: what is due comes first, then the most value per hour. Work whose needs do not fit is left out. */
export function allocate(hours: number, items: Work[], now = new Date()): { chosen: (Work & { why: string })[]; left: (Work & { why: string })[]; used: number } {
  const days = (w: Work) => (w.due ? (Date.parse(w.due) - +now) / 86400_000 : Infinity)
  const rank = (w: Work) => (days(w) <= 7 ? 1000 - Math.max(0, days(w)) : 0) + w.value / Math.max(0.25, w.hours)
  const known = new Set(items.map((i) => i.id)), order = [...items].sort((a, b) => rank(b) - rank(a) || a.title.localeCompare(b.title))
  const chosen: (Work & { why: string })[] = [], left: (Work & { why: string })[] = [], has = new Set<string>()
  let used = 0, moved = true
  let rest = order
  while (moved) {
    moved = false
    const later: Work[] = []
    for (const w of rest) {
      if ((w.needs ?? []).some((n) => known.has(n) && !has.has(n)) || used + w.hours > hours + 1e-9) { later.push(w); continue }
      chosen.push({ ...w, why: days(w) < 0 ? 'Overdue' : days(w) <= 7 ? `Due in ${Math.max(0, Math.ceil(days(w)))} day${Math.ceil(days(w)) === 1 ? '' : 's'}` : `High value for its ${w.hours} h` })
      used += w.hours; has.add(w.id); moved = true
      // Start again from the best: something that was waiting may be possible now.
      later.push(...rest.slice(rest.indexOf(w) + 1)); break
    }
    rest = later
  }
  for (const w of rest) left.push({ ...w, why: (w.needs ?? []).some((n) => known.has(n) && !has.has(n)) ? 'Waits for something else' : 'Does not fit in the time' })
  return { chosen, left, used }
}
