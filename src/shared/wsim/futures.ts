// WORLD SIMULATOR 2 — future world generator: several possible pathways to 2100, never one prediction.
// Population starts from the UN medium projection. Income follows conditional convergence towards a moving
// technology frontier. Emissions follow income, energy intensity and the clean-energy share; warming follows
// cumulative CO₂ (IPCC AR6 TCRE) and feeds back as damage. Every parameter is sampled in a Monte Carlo.
import { latest, rng, type Band, type Dataset, type Param } from '../worldsim'

export interface FutureInput { name: string; technology: number; population: number; climate: number; growth: number; cooperation: number; energy: number; industry: number }
export const FUTURE_KNOBS: { id: Exclude<keyof FutureInput, 'name'>; label: string; low: string; high: string }[] = [
  { id: 'technology', label: 'Technology adoption', low: 'slow', high: 'rapid' },
  { id: 'population', label: 'Population growth', low: 'below UN medium', high: 'above UN medium' },
  { id: 'climate', label: 'Climate sensitivity', low: 'mild', high: 'severe' },
  { id: 'growth', label: 'Economic development', low: 'weak catch-up', high: 'strong catch-up' },
  { id: 'cooperation', label: 'International cooperation', low: 'fragmented', high: 'cooperative' },
  { id: 'energy', label: 'Energy transition', low: 'fossil', high: 'rapid clean' },
  { id: 'industry', label: 'Industrial development', low: 'services-led', high: 'industry-led' }
]
export const FUTURE_PRESETS: FutureInput[] = [
  { name: 'Middle of the road', technology: 0, population: 0, climate: 0, growth: 0, cooperation: 0, energy: 0, industry: 0 },
  { name: 'Green cooperation', technology: 0.4, population: -0.3, climate: 0, growth: 0.3, cooperation: 0.8, energy: 0.9, industry: 0 },
  { name: 'Fragmented world', technology: -0.4, population: 0.5, climate: 0.2, growth: -0.6, cooperation: -0.9, energy: -0.4, industry: 0 },
  { name: 'Technology surge', technology: 1, population: -0.2, climate: 0, growth: 0.5, cooperation: 0.2, energy: 0.4, industry: 0.3 },
  { name: 'Fossil-fuelled growth', technology: 0.5, population: 0, climate: 0.2, growth: 0.6, cooperation: 0.3, energy: -0.9, industry: 0.6 }
]
export const MILESTONES = [2030, 2040, 2050, 2075, 2100]
export const FUTURE_PARAMS: Param[] = [
  { id: 'frontier', label: 'Growth of the technology frontier (% a year, per person)', range: [0.7, 1.3, 1.9], basis: 'US income per person grew about 1.5–2% a year in the 20th century and more slowly since 2005.' },
  { id: 'beta', label: 'Speed of catching up with the frontier (% of the gap a year)', range: [0.3, 1, 1.8], basis: 'Conditional convergence is usually put near 2% a year among similar countries, and is weaker worldwide.' },
  { id: 'intensity', label: 'Yearly fall in energy and carbon use per unit of GDP (%)', range: [1, 1.8, 2.6], basis: 'World carbon intensity has fallen about 1–2% a year since 1990.' },
  { id: 'tcre', label: 'Warming per 1,000 Gt of CO₂ (°C)', range: [0.27, 0.45, 0.63], basis: 'IPCC AR6: likely range 0.27–0.63 °C.' },
  { id: 'damage', label: 'GDP lost per °C² of extra warming (%)', range: [0.2, 0.7, 2], basis: 'From DICE-type damage functions to the higher Howard & Sterner (2017) estimates.' },
  { id: 'popError', label: 'Population uncertainty by 2100 (share of the medium projection)', range: [-0.12, 0, 0.12], basis: 'Similar to the 80% range of UN probabilistic projections for the world.' }
]

export interface FutureResult {
  input: FutureInput
  years: number[]
  world: { gdp: Band[]; pop: Band[]; gdpPc: Band[]; co2: Band[]; temp: Band[] }
  regions: Record<string, { gdp: number[]; pop: number[] }>
  countries: { iso3: string; name: string; gdp: number[]; pop: number[]; gdpPc: number[] }[]
  assumptions: { label: string; detail: string; kind: 'data' | 'assumption' | 'parameter' }[]
  covered: number
}

const tri = (r: () => number, [lo, m, hi]: [number, number, number]) => {
  const u = r()
  const c = (m - lo) / (hi - lo || 1)
  return u < c ? lo + Math.sqrt(u * (hi - lo) * (m - lo)) : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - m))
}
const band = (xs: number[]): Band => {
  const s = [...xs].sort((a, b) => a - b)
  const q = (p: number) => s[Math.round(p * (s.length - 1))]
  return { p10: q(0.1), p50: q(0.5), p90: q(0.9) }
}

/** unPop[iso3][year] = UN medium projection. temp0 = observed warming now (°C above 1850–1900). */
export function simulateFuture(ds: Dataset, unPop: Record<string, Record<number, number>>, temp0: number | null, input: FutureInput, runs = 150, seed = 42): FutureResult {
  const y0 = new Date().getFullYear() - 1
  const years = Array.from({ length: Math.floor((2100 - y0) / 5) + 1 }, (_, i) => y0 + i * 5).filter((y) => y < 2100)
  for (const m of [...MILESTONES]) if (m > y0) years.push(m)
  const ys = [...new Set(years)].sort((a, b) => a - b)
  const cs = ds.countries.flatMap((c) => {
    const v = ds.values[c.iso3] ?? {}
    const gdp = latest(v.gdp)
    const pop = latest(v.population)
    const un = unPop[c.iso3]
    if (!gdp || !pop || !un?.[2100] || !un[y0 + 1]) return []
    const ppp = latest(v.gdpPpp)?.v
    return [{ iso3: c.iso3, name: c.name, region: c.region, pop0: pop.v, y: gdp.v / pop.v, ppp: (ppp ?? gdp.v) / pop.v, un, inst: Math.max(0.15, Math.min(1.4, 0.75 + 0.35 * (latest(v.govEffect)?.v ?? -0.2))), co2: latest(v.co2pc)?.v ?? 0, clean: (latest(v.renewables)?.v ?? 15) / 100, hot: Math.max(0.6, Math.min(1.8, 1.7 - (latest(v.gdpPc)?.v ?? 5000) / 50000)) , manuf: (latest(v.manufShare)?.v ?? 12) / 100 }]
  })
  const top = Math.max(1, ...cs.filter((c) => c.pop0 > 2e7).map((c) => c.ppp)) // frontier: the richest large economy
  const N = cs.length
  const P = (r: (() => number) | null) => Object.fromEntries(FUTURE_PARAMS.map((p) => [p.id, r ? tri(r, p.range) : p.range[1]]))
  const run = (p: Record<string, number>) => {
    const inc = cs.map((c) => c.y)
    const rel = cs.map((c) => c.ppp / top)
    const intens = cs.map((c) => (c.y > 0 ? c.co2 / c.y : 0))
    let temp = temp0 ?? 1.3
    const t0 = temp
    const gdp: number[][] = cs.map(() => [])
    const pop: number[][] = cs.map(() => [])
    const co2: number[] = []
    const temps: number[] = []
    let dmgPrev = 0
    const frontier = Math.max(0.1, p.frontier + 0.7 * input.technology + 0.15 * input.cooperation)
    const beta = Math.max(0, p.beta * (1 + 0.6 * input.growth + 0.25 * input.cooperation))
    const decline = Math.max(0, p.intensity + 1.6 * input.energy + 0.3 * input.technology - 0.3 * input.industry)
    const tcre = p.tcre * (1 + 0.35 * input.climate)
    for (let y = y0; y <= 2100; y++) {
      const at = ys.indexOf(y)
      const k = (y - y0) / (2100 - y0)
      let em = 0
      const dmg = Math.max(0, p.damage * (temp - t0) ** 2)
      const step = dmg - dmgPrev
      dmgPrev = dmg
      for (let i = 0; i < N; i++) {
        const c = cs[i]
        const n = (y <= y0 ? c.pop0 : (c.un[y] ?? c.pop0)) * (1 + (p.popError + 0.12 * input.population) * k ** 1.3)
        if (y > y0) {
          const gap = Math.log(1 / Math.max(0.01, Math.min(1.5, rel[i])))
          const g = frontier + beta * gap * c.inst + 0.4 * input.industry * c.manuf - step * c.hot * (1 - 0.2 * input.cooperation)
          inc[i] *= 1 + Math.max(-5, Math.min(8, g)) / 100
          rel[i] *= (1 + Math.max(-5, Math.min(8, g)) / 100) / (1 + frontier / 100)
          intens[i] *= 1 - Math.min(12, decline * (1 + 0.5 * k)) / 100
        }
        em += n * inc[i] * intens[i]
        if (at >= 0) ((gdp[i][at] = n * inc[i]), (pop[i][at] = n))
      }
      if (at >= 0) ((co2[at] = em / 1e9), (temps[at] = temp))
      temp += (em / 1e9 / 1000) * tcre
    }
    return { gdp, pop, co2, temps }
  }
  const r = rng(seed)
  const sims = Array.from({ length: runs }, () => run(P(r)))
  const mid = run(P(null))
  const sum = (m: number[][], t: number) => m.reduce((a, x) => a + x[t], 0)
  const T = ys.map((_, t) => t)
  const regions: FutureResult['regions'] = {}
  cs.forEach((c, i) => T.forEach((t) => { const g = (regions[c.region] ??= { gdp: T.map(() => 0), pop: T.map(() => 0) }); g.gdp[t] += mid.gdp[i][t]; g.pop[t] += mid.pop[i][t] }))
  return {
    input,
    years: ys,
    world: { gdp: T.map((t) => band(sims.map((s) => sum(s.gdp, t)))), pop: T.map((t) => band(sims.map((s) => sum(s.pop, t)))), gdpPc: T.map((t) => band(sims.map((s) => sum(s.gdp, t) / sum(s.pop, t)))), co2: T.map((t) => band(sims.map((s) => s.co2[t]))), temp: T.map((t) => band(sims.map((s) => s.temps[t]))) },
    regions,
    countries: cs.map((c, i) => ({ iso3: c.iso3, name: c.name, gdp: mid.gdp[i], pop: mid.pop[i], gdpPc: mid.gdp[i].map((g, t) => g / mid.pop[i][t]) })).sort((a, b) => b.gdp[T.length - 1] - a.gdp[T.length - 1]),
    assumptions: [
      { kind: 'data', label: 'Starting point', detail: `Latest World Bank income, population and CO₂ for ${N} economies; UN World Population Prospects medium projection to 2100${temp0 ? `; observed warming ${temp0.toFixed(2)} °C` : ''}.` },
      ...FUTURE_PARAMS.map((p) => ({ kind: 'parameter' as const, label: p.label, detail: `Sampled ${p.range[0]} to ${p.range[2]} (most likely ${p.range[1]}), then shifted by your settings. ${p.basis}` })),
      { kind: 'assumption', label: 'Not modelled', detail: 'Wars, pandemics, exchange-rate shifts, tipping points, carbon removal and new institutions. Methane and other gases are left out too, so warming is probably understated. GDP is in today’s US$.' },
      { kind: 'assumption', label: 'What this is', detail: 'A “what if these conditions held” pathway. Nobody can predict 2100; compare pathways rather than reading one number as a forecast.' }
    ],
    covered: N
  }
}
