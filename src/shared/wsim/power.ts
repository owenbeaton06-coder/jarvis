// WORLD SIMULATOR 2 — global power index. Nine separate categories built from published statistics; the user
// sets the weights. There is no objective "power": the choice of indicators and weights is a judgement, and
// the index says so and shows every input.
import { IND, ORGANIZATIONS, latest, type Dataset } from '../worldsim'

export const POWER_CATEGORIES: { id: string; label: string; why: string; parts: { key: string; weight: number; log?: boolean; invert?: boolean }[] }[] = [
  { id: 'economic', label: 'Economic power', why: 'Total output counts most, then output per person.', parts: [{ key: 'gdp', weight: 3, log: true }, { key: 'gdpPpp', weight: 2, log: true }, { key: 'gdpPc', weight: 1, log: true }] },
  { id: 'technology', label: 'Technological development', why: 'Research effort, patents, high-tech exports, internet use.', parts: [{ key: 'rnd', weight: 2 }, { key: 'patents', weight: 2, log: true }, { key: 'hightech', weight: 1 }, { key: 'internet', weight: 1 }] },
  { id: 'industry', label: 'Industrial capacity', why: 'Size and share of manufacturing, and investment.', parts: [{ key: 'manufValue', weight: 3, log: true }, { key: 'manufShare', weight: 1 }, { key: 'investment', weight: 1 }] },
  { id: 'resources', label: 'Natural resources', why: 'Land, farmland, resource income, reserves, energy independence.', parts: [{ key: 'landArea', weight: 1, log: true }, { key: 'arable', weight: 0.5 }, { key: 'resourceRents', weight: 1 }, { key: 'oilReserves', weight: 1, log: true }, { key: 'gasReserves', weight: 1, log: true }, { key: 'energyImports', weight: 1, invert: true }] },
  { id: 'demography', label: 'Demographic strength', why: 'Size, growth and a young enough population.', parts: [{ key: 'population', weight: 2, log: true }, { key: 'labour', weight: 1, log: true }, { key: 'popGrowth', weight: 0.5 }, { key: 'age65', weight: 0.5, invert: true }] },
  { id: 'infrastructure', label: 'Infrastructure', why: 'Logistics quality, electricity, internet, urbanisation.', parts: [{ key: 'logistics', weight: 2 }, { key: 'electricity', weight: 1 }, { key: 'internet', weight: 1 }, { key: 'urban', weight: 0.5 }] },
  { id: 'trade', label: 'International trade', why: 'Total export value and openness.', parts: [{ key: '_exportValue', weight: 3, log: true }, { key: 'exports', weight: 1 }, { key: 'fdi', weight: 0.5 }] },
  { id: 'diplomacy', label: 'Diplomatic influence', why: 'The most subjective category: membership of major groups and permanent UN Security Council seats, plus military budget.', parts: [{ key: '_forums', weight: 2 }, { key: '_military', weight: 1, log: true }] },
  { id: 'human', label: 'Human development', why: 'Long lives, schooling, income, stability.', parts: [{ key: 'lifeExp', weight: 2 }, { key: 'humanCapital', weight: 1.5 }, { key: 'secondary', weight: 1 }, { key: 'gdpPc', weight: 1, log: true }, { key: 'stability', weight: 0.5 }] }
]
const DERIVED: Record<string, string> = { _exportValue: 'Export value (exports % × GDP)', _forums: 'Seats in major groups (points)', _military: 'Military budget (% × GDP)' }
export const partLabel = (k: string) => DERIVED[k] ?? IND[k]?.label ?? k
const P5 = ['USA', 'CHN', 'RUS', 'FRA', 'GBR'] // permanent members of the UN Security Council
const FORUM: Record<string, number> = { G7: 2, G20: 2, NATO: 1, EU: 1, BRICS: 1, ASEAN: 0.5, GCC: 0.5, SCO: 0.5, OPEC: 0.5, CPTPP: 0.5, USMCA: 0.5, MERCOSUR: 0.5, EFTA: 0.5 }

export interface PowerRow { iso3: string; name: string; score: number; rank: number; categories: Record<string, { score: number | null; coverage: number }>; missing: string[]; why: string }

export function powerIndex(ds: Dataset, weights: Record<string, number>): { rows: PowerRow[]; excluded: number } {
  const cs = ds.countries.filter((c) => (latest(ds.values[c.iso3]?.population)?.v ?? 0) >= 1e6)
  const raw = (iso: string, k: string): number | null => {
    const v = ds.values[iso] ?? {}
    const g = latest(v.gdp)?.v
    if (k === '_exportValue') return g && latest(v.exports) ? (latest(v.exports)!.v / 100) * g : null
    if (k === '_military') return g && latest(v.military) ? (latest(v.military)!.v / 100) * g : null
    if (k === '_forums') return ORGANIZATIONS.reduce((a, o) => a + (o.members.includes(iso) ? (FORUM[o.id] ?? 0.5) : 0), 0) + (P5.includes(iso) ? 4 : 0)
    return latest(v[k])?.v ?? null
  }
  // Each indicator → 0–100 between its 5th and 95th percentile (log scale for sizes), so outliers don't rule.
  const norm = new Map<string, Map<string, number>>()
  for (const cat of POWER_CATEGORIES)
    for (const p of cat.parts) {
      const id = `${cat.id}/${p.key}`
      const f = (x: number) => (p.log ? Math.log10(Math.max(x, 1)) : x)
      const vals = cs.map((c) => [c.iso3, raw(c.iso3, p.key)] as const).filter((x): x is readonly [string, number] => x[1] !== null)
      const s = vals.map(([, v]) => f(v)).sort((a, b) => a - b)
      const lo = s[Math.floor(0.05 * (s.length - 1))] ?? 0
      const hi = p.log ? (s[s.length - 1] ?? 1) : (s[Math.ceil(0.95 * (s.length - 1))] ?? 1)
      norm.set(id, new Map(vals.map(([c, v]) => { const x = Math.max(0, Math.min(1, (f(v) - lo) / (hi - lo || 1))); return [c, (p.invert ? 1 - x : x) * 100] })))
    }
  const wsum = POWER_CATEGORIES.reduce((a, c) => a + Math.max(0, weights[c.id] ?? 1), 0) || 1
  let excluded = 0
  const rows = cs.flatMap((c) => {
    const categories: PowerRow['categories'] = {}
    const missing: string[] = []
    let score = 0
    let have = 0
    for (const cat of POWER_CATEGORIES) {
      const got = cat.parts.map((p) => ({ p, v: norm.get(`${cat.id}/${p.key}`)!.get(c.iso3) }))
      const ok = got.filter((x) => x.v !== undefined)
      got.filter((x) => x.v === undefined).forEach((x) => missing.push(partLabel(x.p.key)))
      const w = ok.reduce((a, x) => a + x.p.weight, 0)
      const s = w ? ok.reduce((a, x) => a + x.v! * x.p.weight, 0) / w : null
      categories[cat.id] = { score: s, coverage: ok.length / got.length }
      const cw = Math.max(0, weights[cat.id] ?? 1)
      if (s !== null) ((score += s * cw), (have += cw))
    }
    if (have < wsum * 0.6) return (excluded++, [])
    return [{ iso3: c.iso3, name: c.name, score: score / have, rank: 0, categories, missing: [...new Set(missing)], why: '' }]
  })
  rows.sort((a, b) => b.score - a.score)
  rows.forEach((r, i) => {
    r.rank = i + 1
    const s = POWER_CATEGORIES.filter((c) => r.categories[c.id].score !== null && (weights[c.id] ?? 1) > 0).map((c) => ({ l: c.label.toLowerCase(), pull: (r.categories[c.id].score! - r.score) * (weights[c.id] ?? 1), s: r.categories[c.id].score! })).sort((a, b) => b.pull - a.pull)
    const f = (x: (typeof s)[number]) => `${x.l} (${x.s.toFixed(0)})`
    r.why = s.length > 3 ? `Lifted by ${s.slice(0, 2).map(f).join(' and ')}; held back by ${s.slice(-2).reverse().map(f).join(' and ')}.${r.missing.length ? ` Missing: ${r.missing.slice(0, 4).join(', ')}${r.missing.length > 4 ? '…' : ''}.` : ''}` : ''
  })
  return { rows, excluded }
}
