// WORLD SIMULATOR 2 — modules. Each one turns a high-level choice (a policy mix, a technology, a disaster, a
// resource discovery, a lost supplier) into per-country effects for the shared engine, scaled by that
// country's real data. Every number the module assumes is a Param with a range and a stated basis, and every
// exposure it read or calculated is returned as a note. Ranges are deliberately wide: evidence is mixed.
import { latest, type CountryBase, type Dataset, type Param } from '../worldsim'

export type Channel = 'growth' | 'inflation' | 'debt' | 'unemployment' | 'exports' | 'migration'
export interface ChannelItem {
  iso3: string
  channel: Channel
  /** The sampled parameter is multiplied by this (the country's exposure × the size of the change). */
  param: string
  scale: number
  /** level: one-off step spread over lag years. hit: loss then partial recovery. rate: sustained every year. */
  profile: 'level' | 'hit' | 'rate'
  start: number
  years: number
  lag?: number
  recover?: number
}
export interface Compiled {
  items: ChannelItem[]
  params: Param[]
  notes: { label: string; value: string; kind: 'data' | 'assumption' | 'calculation' }[]
  focus: string[]
}

// ---------------------------------------------------------------- policy
export const LEVERS = [
  { id: 'tax', label: 'Taxation', unit: 'pp of GDP', min: -10, max: 10, step: 0.5, trade: 'More revenue and lower debt, but weaker demand now and slightly weaker incentives later.' },
  { id: 'spending', label: 'Government spending (day-to-day)', unit: 'pp of GDP', min: -10, max: 10, step: 0.5, trade: 'Lifts demand while it lasts; adds to debt every year.' },
  { id: 'education', label: 'Education investment', unit: 'pp of GDP', min: -3, max: 5, step: 0.25, trade: 'Costs now; the pay-off arrives about a decade later, when pupils start work.' },
  { id: 'healthcare', label: 'Healthcare investment', unit: 'pp of GDP', min: -3, max: 5, step: 0.25, trade: 'Costs now; modest, slow gains from a healthier workforce.' },
  { id: 'infrastructure', label: 'Infrastructure', unit: 'pp of GDP', min: -3, max: 6, step: 0.25, trade: 'Strong gains if projects are well run; debt if they are not.' },
  { id: 'rnd', label: 'Research and development', unit: 'pp of GDP', min: -2, max: 4, step: 0.1, trade: 'Raises long-run productivity after a lag; uncertain and slow.' },
  { id: 'industrial', label: 'Industrial policy', unit: 'pp of GDP', min: 0, max: 4, step: 0.25, trade: 'Mixed evidence: can build export industries or waste money.' },
  { id: 'energy', label: 'Clean energy and efficiency investment', unit: 'pp of GDP', min: 0, max: 5, step: 0.25, trade: 'Cuts fuel imports over time; hurts if fuel exports are the main income.' },
  { id: 'immigration', label: 'Extra net immigration', unit: 'per 1,000 people a year', min: -10, max: 15, step: 0.5, trade: 'More workers and total GDP; GDP per person changes much less.' },
  { id: 'trade', label: 'Trade openness', unit: 'pp of GDP', min: -30, max: 30, step: 1, trade: 'Higher productivity, but more exposure to shocks abroad.' }
] as const
export type LeverId = (typeof LEVERS)[number]['id']
export interface PolicyInput { country: string; years: number; levers: Partial<Record<LeverId, number>> }

// ---------------------------------------------------------------- technology
export const TECHS = [
  { id: 'ai', label: 'Artificial intelligence', range: [0.07, 0.4, 1.3], jobs: 0.25, basis: 'From cautious (Acemoglu 2024: under 0.7% TFP in ten years) to optimistic (Goldman Sachs 2023: about 1.5 pp a year at the peak).', ramp: 10, by: 'services and data readiness' },
  { id: 'robotics', label: 'Robotics', range: [0.05, 0.2, 0.4], jobs: 0.4, basis: 'Graetz & Michaels 2018 (about +0.36 pp a year in labour productivity, 17 countries); job losses in Acemoglu & Restrepo 2020.', ramp: 8, by: 'manufacturing share' },
  { id: 'automation', label: 'Workplace automation', range: [0.05, 0.25, 0.6], jobs: 0.4, basis: 'Wide range across OECD and McKinsey automation studies; assumption.', ramp: 10, by: 'manufacturing share' },
  { id: 'biotech', label: 'Biotechnology', range: [0.02, 0.08, 0.2], jobs: 0, basis: 'Assumption: health and crop-yield gains; no consensus macro estimate.', ramp: 12, by: 'agriculture and health' },
  { id: 'renewables', label: 'Renewable energy', range: [0, 0.06, 0.15], jobs: -0.05, basis: 'Assumption around IEA/IRENA scenario results; fuel exporters lose export income.', ramp: 10, by: 'fuel imports' },
  { id: 'nuclear', label: 'Nuclear energy', range: [0, 0.03, 0.1], jobs: 0, basis: 'Assumption: cheaper firm power after long construction times.', ramp: 15, by: 'fuel imports' },
  { id: 'manufacturing', label: 'Advanced manufacturing', range: [0.03, 0.12, 0.3], jobs: 0.15, basis: 'Assumption, scaled by each country’s manufacturing share.', ramp: 8, by: 'manufacturing share' },
  { id: 'space', label: 'Space technology', range: [0, 0.02, 0.06], jobs: 0, basis: 'Assumption: the space economy is well under 1% of world GDP today.', ramp: 15, by: 'research capacity' },
  { id: 'quantum', label: 'Quantum computing', range: [0, 0.02, 0.1], jobs: 0, basis: 'Assumption: no observed macro effect yet; highly speculative.', ramp: 15, by: 'research capacity' }
] as const
export type TechId = (typeof TECHS)[number]['id']
export const ADOPTION = { slow: { mul: 0.5, ramp: 1.8, label: 'Slow adoption' }, central: { mul: 1, ramp: 1, label: 'Central adoption' }, fast: { mul: 1.4, ramp: 0.6, label: 'Fast adoption' }, leaders: { mul: 1.2, ramp: 0.8, label: 'Leaders only (concentrated gains)' } } as const
export interface TechInput { tech: TechId; adoption: keyof typeof ADOPTION; countries: string[] | 'world'; start: number }

// ---------------------------------------------------------------- disasters
export const HAZARDS = [
  { id: 'sea', label: 'Rising sea level', range: [0.01, 0.03, 0.08], basis: 'Loss per 1% of people living below 5 m, before adaptation. Assumption in line with the wide range in Hinkel et al. 2014.', profile: 'level', lag: 15 },
  { id: 'drought', label: 'Drought', range: [0.1, 0.25, 0.5], basis: 'Loss per 1% of GDP in farming at full severity, raised by water stress. Assumption guided by World Bank drought studies.', profile: 'hit', lag: 3 },
  { id: 'flood', label: 'Flooding', range: [0.2, 0.7, 2], basis: 'First-year loss from a severe national flood; disaster–growth literature (e.g. Felbermayr & Gröschl 2014).', profile: 'hit', lag: 3 },
  { id: 'wildfire', label: 'Wildfires', range: [0.05, 0.3, 1], basis: 'Assumption: scaled by forest cover; severe national fire seasons have cost well under 1–2% of GDP.', profile: 'hit', lag: 2 },
  { id: 'crops', label: 'Agricultural disruption', range: [0.3, 0.5, 0.8], basis: 'Assumption: share of the lost harvest value that reaches GDP after stocks and substitution.', profile: 'hit', lag: 2 },
  { id: 'storm', label: 'Extreme weather (storms, heat)', range: [0.2, 0.8, 2.5], basis: 'Cyclone and heat studies (e.g. Hsiang & Jina 2014); damage is larger where capacity is low.', profile: 'hit', lag: 5 },
  { id: 'water', label: 'Long-term water scarcity', range: [0.02, 0.1, 0.3], basis: 'Growth drag per year at 100% water stress. World Bank “High and Dry” (2016) gives large regional losses by 2050; assumption.', profile: 'rate', lag: 5 },
  { id: 'degradation', label: 'Environmental degradation', range: [0.01, 0.04, 0.1], basis: 'Growth drag per 10% of GDP that depends on farming and natural resources. Assumption.', profile: 'rate', lag: 8 }
] as const
export type HazardId = (typeof HAZARDS)[number]['id']
export interface DisasterInput { hazard: HazardId; severity: number; countries: string[] | 'world'; start: number; years: number }

// ---------------------------------------------------------------- resources
export const RESOURCES = [
  { id: 'oil', label: 'Oil', unit: 'billion barrels', per: 1e9, priceUnit: 'US$ per barrel', price: 75, commodity: 'oil', co2: 0.43, co2Unit: 't CO₂ per barrel (US EPA)', size: 5, max: 100 },
  { id: 'gas', label: 'Natural gas', unit: 'trillion m³', per: 1e12, priceUnit: 'US$ per m³', price: 0.25, co2: 0.0019, co2Unit: 't CO₂ per m³', size: 1, max: 20 },
  { id: 'lithium', label: 'Lithium (as carbonate)', unit: 'million tonnes', per: 1e6, priceUnit: 'US$ per tonne', price: 12000, size: 10, max: 100 },
  { id: 'copper', label: 'Copper', unit: 'million tonnes', per: 1e6, priceUnit: 'US$ per tonne', price: 9500, commodity: 'metals', size: 20, max: 200 },
  { id: 'rare', label: 'Rare earth elements (oxides)', unit: 'million tonnes', per: 1e6, priceUnit: 'US$ per tonne', price: 15000, size: 2, max: 50 },
  { id: 'uranium', label: 'Uranium', unit: 'thousand tonnes', per: 1e3, priceUnit: 'US$ per tonne', price: 180000, size: 100, max: 2000 },
  { id: 'farmland', label: 'New productive farmland', unit: 'million hectares', per: 1e6, priceUnit: 'US$ of output per hectare a year', price: 1200, annual: true, size: 2, max: 50 },
  { id: 'other', label: 'Other mineral', unit: 'million tonnes', per: 1e6, priceUnit: 'US$ per tonne', price: 1000, size: 50, max: 2000 }
] as { id: string; label: string; unit: string; per: number; priceUnit: string; price: number; commodity?: string; co2?: number; co2Unit?: string; annual?: boolean; size: number; max: number }[]
export interface ResourceInput { resource: string; country: string; size: number; price: number; lead: number; life: number }

// ---------------------------------------------------------------- supply
/** Exposures are read from observed trade when the scenario is made and stored, so a re-run is identical. */
export interface SupplyInput { supplier: string; product: string; productLabel: string; loss: number; years: number; year: number; buyers: { iso3: string; pctGdp: number; share: number }[]; supplierPctGdp: number }

export type ModuleShock =
  | { type: 'module'; module: 'policy'; input: PolicyInput }
  | { type: 'module'; module: 'technology'; input: TechInput }
  | { type: 'module'; module: 'disaster'; input: DisasterInput }
  | { type: 'module'; module: 'resource'; input: ResourceInput }
  | { type: 'module'; module: 'supply'; input: SupplyInput }

const cl = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const sg = (x: number) => `${x >= 0 ? '+' : ''}${x}`
const money = (v: number) => (Math.abs(v) >= 1e12 ? `$${(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${(v / 1e6).toFixed(0)} million`)
const people = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)} billion` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} million` : Math.round(v).toLocaleString('en-US'))
const where = (c: string[] | 'world', name: (iso3: string) => string) => (c === 'world' ? 'worldwide' : c.map(name).join(', '))

export function moduleTitle(s: ModuleShock, name: (iso3: string) => string = (x) => x): string {
  switch (s.module) {
    case 'policy':
      return `${name(s.input.country)} policy mix (${LEVERS.filter((l) => s.input.levers[l.id]).map((l) => `${l.label.toLowerCase()} ${sg(s.input.levers[l.id]!)} ${l.unit}`).join(', ') || 'no change'}) for ${s.input.years} years`
    case 'technology':
      return `${TECHS.find((t) => t.id === s.input.tech)?.label ?? s.input.tech}, ${ADOPTION[s.input.adoption]?.label.toLowerCase()}, ${where(s.input.countries, name)}`
    case 'disaster':
      return `${HAZARDS.find((h) => h.id === s.input.hazard)?.label ?? s.input.hazard} at ${Math.round(s.input.severity * 100)}% severity, ${where(s.input.countries, name)}`
    case 'resource': {
      const r = RESOURCES.find((x) => x.id === s.input.resource)
      return `${name(s.input.country)} finds ${s.input.size} ${r?.unit ?? ''} of ${r?.label.toLowerCase() ?? s.input.resource}`
    }
    case 'supply':
      return `${name(s.input.supplier)} supplies ${Math.round(s.input.loss * 100)}% less ${s.input.productLabel.toLowerCase()} for ${s.input.years} year(s)`
  }
}

/** 0–1: how ready a country is to use new technology (research, internet, schooling, institutions). */
export function readiness(ds: Dataset, iso3: string): { v: number; used: number } {
  const x = ds.values[iso3] ?? {}
  const parts = [
    [latest(x.rnd)?.v, 0, 3.5],
    [latest(x.internet)?.v, 20, 98],
    [latest(x.secondary)?.v, 30, 115],
    [latest(x.govEffect)?.v, -1.5, 1.8]
  ].filter((p): p is [number, number, number] => p[0] !== undefined)
  return { v: parts.length ? parts.reduce((a, [v, lo, hi]) => a + cl((v - lo) / (hi - lo), 0, 1), 0) / parts.length : 0.3, used: parts.length }
}

export function compileModule(ds: Dataset, bases: CountryBase[], s: ModuleShock): Compiled {
  const out: Compiled = { items: [], params: [], notes: [], focus: [] }
  const param = (id: string, label: string, range: readonly [number, number, number], basis: string) => {
    if (!out.params.some((p) => p.id === id)) out.params.push({ id, label, range: [...range] as [number, number, number], basis })
    return id
  }
  const push = (i: ChannelItem) => i.scale !== 0 && Number.isFinite(i.scale) && out.items.push(i)
  const note = (label: string, value: string, kind: Compiled['notes'][number]['kind']) => out.notes.push({ label, value, kind })
  const val = (iso3: string, k: string) => latest(ds.values[iso3]?.[k], 20)
  const pick = (c: string[] | 'world') => (c === 'world' ? bases : bases.filter((b) => c.includes(b.meta.iso3)))

  if (s.module === 'policy') {
    const { country, years, levers } = s.input
    const b = bases.find((x) => x.meta.iso3 === country)
    if (!b) return out
    out.focus = [country]
    const L = (id: LeverId) => levers[id] ?? 0
    const put = (channel: Channel, p: string, scale: number, profile: ChannelItem['profile'], start = 0, lag = 1, recover?: number) => push({ iso3: country, channel, param: p, scale, profile, start, years: years - start, lag, recover })
    // What the budget pays for: every spending lever costs its own size each year; taxes bring most of theirs in.
    const cost = L('spending') + L('education') + L('healthcare') + L('infrastructure') + L('rnd') + L('industrial') + L('energy') * 0.5
    put('debt', param('pol.debt', 'Share of the budget cost that ends up as debt', [0.8, 0.9, 1], 'Some of the cost comes back as extra tax revenue.'), cost, 'rate')
    put('debt', param('pol.taxTake', 'Share of a tax rise that is actually collected', [0.6, 0.8, 0.95], 'Behavioural response; IMF and OECD tax-capacity work.'), -L('tax'), 'rate')
    const demand = param('pol.multiplier', 'Fiscal multiplier (year one)', [0.4, 0.8, 1.2], 'IMF and OECD multiplier surveys. The demand boost fades as the economy adjusts.')
    put('growth', demand, cost, 'hit', 0, 5, 0.8)
    put('growth', param('pol.taxDemand', 'Output effect of a 1 pp of GDP tax rise', [-1.1, -0.6, -0.2], 'Estimates range from small to well above 1 (Romer & Romer 2010 is higher still).'), L('tax'), 'level', 0, 3)
    put('growth', param('pol.taxLong', 'Long-run growth effect per pp of GDP in tax', [-0.06, -0.025, 0], 'Weak and disputed in cross-country evidence.'), L('tax'), 'rate', 0, 5)
    put('growth', param('pol.edu', 'Long-run growth per pp of GDP on education', [0.02, 0.08, 0.16], 'Skills–growth studies (Hanushek & Woessmann); depends heavily on quality.'), L('education'), 'rate', Math.min(8, years), 8)
    put('growth', param('pol.health', 'Long-run growth per pp of GDP on health', [0, 0.04, 0.09], 'Small participation and productivity gains; assumption.'), L('healthcare'), 'rate', Math.min(4, years), 6)
    put('growth', param('pol.infraLevel', 'Output gain per pp of GDP in public investment, over 4 years', [0.4, 1.5, 2.5], 'IMF World Economic Outlook, October 2014, chapter 3 (about 1.5% after four years, advanced economies).'), L('infrastructure'), 'level', 0, 4)
    put('growth', param('pol.infraRate', 'Continuing growth per pp of GDP in public investment', [0.01, 0.05, 0.12], 'Public-capital elasticity estimates; diminishing returns.'), L('infrastructure'), 'rate', Math.min(4, years), 4)
    put('growth', param('pol.rnd', 'Long-run growth per pp of GDP on R&D', [0.05, 0.15, 0.35], 'OECD R&D elasticities (Guellec & van Pottelsberghe 2004).'), L('rnd'), 'rate', Math.min(4, years), 6)
    put('growth', param('pol.industrial', 'Growth per pp of GDP on industrial policy', [-0.08, 0.03, 0.15], 'Genuinely mixed evidence: the sign itself is uncertain.'), L('industrial'), 'rate', Math.min(2, years), 5)
    put('exports', param('pol.indExports', 'Extra exports (% of GDP) per pp on industrial policy', [0, 0.4, 1], 'Assumption.'), L('industrial'), 'rate', Math.min(2, years), 5)
    const fuel = b.fuelNet
    put('growth', param('pol.energy', 'Long-run growth per pp of GDP on clean energy', [-0.03, 0.03, 0.08], 'Assumption: energy savings against higher capital cost.'), L('energy') * (fuel < 0 ? 1 : 0.3), 'rate', 2, 6)
    if (L('immigration')) put('migration', param('pol.migration', 'Share of planned immigration that happens', [0.7, 0.9, 1], 'Assumption.'), (L('immigration') / 1000) * b.pop, 'rate')
    put('growth', param('pol.trade', 'Income gain per pp of GDP in extra trade', [0.05, 0.2, 0.5], 'Trade–income estimates (Feyrer 2019 at the high end).'), L('trade'), 'level', 0, 8)
    put('exports', param('pol.tradeExports', 'Share of extra trade that is exports', [0.4, 0.5, 0.6], 'Assumption.'), L('trade'), 'rate', 0, 8)
    // High debt makes borrowing dearer; only the part above the start matters.
    if (cost - L('tax') > 0 && b.debt > 60) put('growth', param('pol.debtDrag', 'Growth drag per pp of extra yearly deficit when debt is already high', [-0.05, -0.02, 0], 'Debt–growth link is disputed; small range used.'), cost - L('tax'), 'rate', Math.min(5, years), 5)
    note('Budget change', `${sg(+(cost - L('tax')).toFixed(2))} pp of GDP a year (${money(((cost - L('tax')) / 100) * b.gdp)} at today’s GDP), before extra revenue`, 'calculation')
    note('Starting debt', `${b.debt.toFixed(0)}% of GDP`, 'data')
    for (const [k, l] of [['tax', 'tax'], ['education', 'education'], ['health', 'healthcare'], ['rnd', 'rnd']] as const) {
      const d = val(country, k)
      if (d && L(l as LeverId)) note(`${LEVERS.find((x) => x.id === l)!.label} today${l === 'tax' ? ' (central government)' : ''}`, `${d.v.toFixed(1)}% of GDP (${d.year}) → ${(d.v + L(l as LeverId)).toFixed(1)}%`, 'data')
    }
    for (const l of LEVERS) if (L(l.id)) note(`Trade-off: ${l.label}`, l.trade, 'assumption')
  } else if (s.module === 'technology') {
    const t = TECHS.find((x) => x.id === s.input.tech)!
    const a = ADOPTION[s.input.adoption]
    const p = param(`tech.${t.id}`, `${t.label}: extra growth a year in a fully ready economy (pp)`, t.range, t.basis)
    const pj = t.jobs ? param(`tech.${t.id}.jobs`, `${t.label}: temporary unemployment during adoption (pp)`, t.jobs > 0 ? [0, t.jobs, t.jobs * 3] : [t.jobs * 2, t.jobs, 0], 'Assumption: displaced workers take time to find new jobs; new jobs offset this later.') : null
    const lag = Math.max(2, Math.round(t.ramp * a.ramp))
    const ready: { n: string; v: number }[] = []
    for (const b of pick(s.input.countries)) {
      const c = b.meta.iso3
      const r = readiness(ds, c).v
      if (b.pop >= 1e6 || ds.fictional) ready.push({ n: b.meta.name, v: r })
      const manuf = cl((val(c, 'manufShare')?.v ?? 12) / 15, 0.2, 2)
      const agri = cl((val(c, 'agriShare')?.v ?? 5) / 10, 0.3, 2)
      const sector = t.by === 'manufacturing share' ? manuf : t.by === 'fuel imports' ? cl(-b.fuelNet / 3, 0, 2) : t.by === 'agriculture and health' ? 0.6 + 0.4 * agri : 1
      const use = s.input.adoption === 'leaders' ? (r > 0.65 ? 1 : 0.15) : 0.15 + 0.85 * r
      push({ iso3: c, channel: 'growth', param: p, scale: a.mul * use * sector * (t.by === 'research capacity' ? r : 1), profile: 'rate', start: s.input.start, years: 99, lag })
      if (pj) push({ iso3: c, channel: 'unemployment', param: pj, scale: a.mul * use * (t.by === 'manufacturing share' ? manuf : 1), profile: 'rate', start: s.input.start, years: lag + 5, lag })
      if ((t.id === 'renewables' || t.id === 'nuclear') && b.fuelNet > 1) push({ iso3: c, channel: 'growth', param: param('tech.fuelLoss', 'Growth lost a year per 10% of GDP in net fuel exports (pp)', [0.05, 0.2, 0.5], 'Assumption: falling fuel demand cuts export income.'), scale: (-a.mul * b.fuelNet) / 10, profile: 'rate', start: s.input.start, years: 99, lag })
    }
    ready.sort((x, y) => y.v - x.v)
    note('Most ready to benefit', ready.slice(0, 6).map((x) => `${x.n} ${Math.round(x.v * 100)}`).join(', '), 'calculation')
    if (ready.length > 8) note('Least ready', ready.slice(-5).map((x) => `${x.n} ${Math.round(x.v * 100)}`).join(', '), 'calculation')
    note('Readiness score', 'Average of R&D spending, internet use, secondary schooling and government effectiveness, each scaled 0–100 (World Bank).', 'data')
    note('Scaled by', t.by, 'assumption')
    note('Time to full effect', `about ${lag} years`, 'assumption')
    out.focus = s.input.countries === 'world' ? ['USA', 'CHN', 'DEU', 'IND', 'BRA', 'NGA'] : s.input.countries
  } else if (s.module === 'disaster') {
    const h = HAZARDS.find((x) => x.id === s.input.hazard)!
    const p = param(`haz.${h.id}`, `${h.label}: loss (% of GDP) per unit of exposure`, h.range, h.basis)
    const sev = s.input.severity
    let affected = 0
    let missing = 0
    const rows: { n: string; e: number }[] = []
    for (const b of pick(s.input.countries)) {
      const c = b.meta.iso3
      const agri = val(c, 'agriShare')?.v
      const stress = val(c, 'waterStress')?.v
      const low = val(c, 'lowland')?.v
      const forest = val(c, 'forest')?.v
      const weak = b.meta.income === 'High income' ? 0.6 : b.meta.income === 'Low income' ? 1.5 : 1.1 // coping capacity
      let e = 0
      let hit = 0
      if (h.id === 'sea') (low === undefined ? missing++ : ((e = low), (hit = (b.pop * low) / 100)))
      else if (h.id === 'drought') (agri === undefined ? missing++ : ((e = agri * (1 + cl((stress ?? 0) / 100, 0, 1))), (hit = (b.pop * (val(c, 'agriJobs')?.v ?? agri)) / 100)))
      else if (h.id === 'crops') (agri === undefined ? missing++ : ((e = agri * 0.25), (hit = (b.pop * (val(c, 'agriJobs')?.v ?? agri)) / 100)))
      else if (h.id === 'wildfire') (forest === undefined ? missing++ : (e = (forest / 35) * weak))
      else if (h.id === 'water') (stress === undefined ? missing++ : (e = cl(stress / 100, 0, 2)))
      else if (h.id === 'degradation') e = ((agri ?? 0) + (val(c, 'resourceRents')?.v ?? 0)) / 10
      else e = weak
      if (!e) continue
      affected += hit * sev
      rows.push({ n: b.meta.name, e })
      push({ iso3: c, channel: 'growth', param: p, scale: -e * sev, profile: h.profile, start: s.input.start, years: s.input.years, lag: h.lag, recover: h.id === 'storm' ? 0.3 : 0.7 })
      if (h.id === 'flood' || h.id === 'storm' || h.id === 'wildfire') push({ iso3: c, channel: 'debt', param: param('haz.rebuild', 'Reconstruction cost paid by government (% of GDP)', [0.2, 0.6, 1.5], 'Assumption; insurance and aid cover the rest.'), scale: sev * weak, profile: 'rate', start: s.input.start, years: 2 })
      if (h.id === 'drought' || h.id === 'crops') push({ iso3: c, channel: 'inflation', param: param('haz.food', 'Extra inflation from a failed harvest (pp)', [0.5, 1.5, 4], 'Assumption: food is a bigger part of spending in poorer countries.'), scale: sev * weak * cl((agri ?? 5) / 15, 0.2, 1.5), profile: 'rate', start: s.input.start, years: 1 })
    }
    // A widespread harvest failure raises world food prices, so food importers elsewhere are hit too.
    if (h.id === 'crops' || h.id === 'drought') {
      const farm = (b: CountryBase) => ((val(b.meta.iso3, 'agriShare')?.v ?? 0) / 100) * b.gdp
      const share = pick(s.input.countries).reduce((a, b) => a + farm(b), 0) / (bases.reduce((a, b) => a + farm(b), 0) || 1)
      const lost = share * sev * 0.25
      note('Share of world farm output in the affected area', `${(share * 100).toFixed(1)}%`, 'calculation')
      note('World harvest lost', `about ${(lost * 100).toFixed(1)}% (severity × 25% at most)`, 'assumption')
      const pf = param('haz.price', 'World food-price rise per 1% of harvest lost (%)', [2, 4, 7], 'Inelastic food demand; price-flexibility estimates vary widely.')
      if (lost > 0.001) for (const b of bases) if (b.foodNet < 0) push({ iso3: b.meta.iso3, channel: 'inflation', param: pf, scale: lost * 100 * 0.03 * (b.meta.income === 'High income' ? 0.5 : 1.2), profile: 'rate', start: s.input.start, years: 1 })
    }
    if (affected) note('People exposed', `${people(affected)} (${h.id === 'sea' ? 'living below 5 m, × severity' : 'depending on farm work, × severity'})`, 'calculation')
    rows.sort((x, y) => y.e - x.e)
    note('Most exposed', rows.slice(0, 6).map((r) => r.n).join(', ') || 'none', 'calculation')
    if (missing) note('No exposure data', `${missing} countries were left out rather than guessed`, 'data')
    if (h.id === 'sea') note('Severity scale', '100% is roughly a metre of rise with no new sea defences. Good defences would cut the loss sharply.', 'assumption')
    out.focus = s.input.countries === 'world' ? rows.map((r) => bases.find((b) => b.meta.name === r.n)!).filter((b) => b.pop > 5e6).slice(0, 6).map((b) => b.meta.iso3) : s.input.countries
  } else if (s.module === 'resource') {
    const r = RESOURCES.find((x) => x.id === s.input.resource)!
    const { country, size, price, lead, life } = s.input
    const b = bases.find((x) => x.meta.iso3 === country)
    if (!b) return out
    out.focus = [country]
    const yearly = r.annual ? size * r.per * price : (size * r.per * price) / life
    const share = (yearly / b.gdp) * 100
    const eff = Math.min(share, 60) // very large finds in small economies: cap the modelled share
    const gov = val(country, 'govEffect')?.v ?? 0
    note('Yearly sales at full production', `${money(yearly)} (${share.toFixed(1)}% of today’s GDP)`, 'calculation')
    if (share > 60) note('Capped', 'Sales are far larger than the economy. The model caps their effect at 60% of GDP, so treat this as very uncertain.', 'assumption')
    note('Price', `${price.toLocaleString('en-US')} ${r.priceUnit}, held constant`, 'assumption')
    note('Timing', `production ramps up after ${lead} years and lasts ${life} years`, 'assumption')
    push({ iso3: country, channel: 'growth', param: param('res.invest', 'Investment boom before production (% of GDP per % of GDP in sales)', [0.05, 0.12, 0.25], 'Foreign investment rises before output (Arezki, Ramey & Sheng 2017).'), scale: eff, profile: 'level', start: 0, years: 99, lag: Math.max(1, Math.min(lead, 5)) })
    push({ iso3: country, channel: 'growth', param: param('res.value', 'Share of sales that becomes local GDP', [0.35, 0.55, 0.75], 'Net of imported equipment and foreign profits; assumption.'), scale: eff, profile: 'level', start: lead, years: 99, lag: 5 })
    push({ iso3: country, channel: 'exports', param: param('res.exports', 'Share of the output that is exported', [0.5, 0.75, 0.95], 'Assumption.'), scale: eff, profile: 'rate', start: lead, years: 99, lag: 5 })
    const take = param('res.take', 'Government share of sales', [0.25, 0.4, 0.6], 'Royalties, taxes and state ownership; varies a lot by country.')
    push({ iso3: country, channel: 'debt', param: take, scale: -eff * 0.5, profile: 'rate', start: lead, years: Math.min(life, 99), lag: 5 })
    note('Government revenue', `about ${money(yearly * 0.4)} a year (range ${money(yearly * 0.25)} to ${money(yearly * 0.6)}); the model saves half of it`, 'calculation')
    push({ iso3: country, channel: 'inflation', param: param('res.fx', 'Currency appreciation effect on prices (pp per 10% of GDP in sales)', [-0.8, -0.3, 0], '“Dutch disease”: a stronger currency makes imports cheaper and other exports dearer.'), scale: eff / 10, profile: 'rate', start: lead, years: 4 })
    const curse = param('res.curse', 'Growth lost a year per 10% of GDP in sales, at average governance (pp)', [0, 0.12, 0.35], 'Resource-curse literature (Sachs & Warner; van der Ploeg 2011); strongly dependent on institutions.')
    push({ iso3: country, channel: 'growth', param: curse, scale: (-eff / 10) * cl(1 - gov, 0.1, 2.5), profile: 'rate', start: lead + 3, years: 99, lag: 5 })
    push({ iso3: country, channel: 'unemployment', param: param('res.jobs', 'Fall in unemployment per 10% of GDP in sales (pp)', [-0.6, -0.25, -0.05], 'Extraction needs few workers; most jobs are in services around it.'), scale: eff / 10, profile: 'rate', start: Math.min(1, lead), years: life, lag: 4 })
    const rents = val(country, 'resourceRents')
    const after = (rents?.v ?? 0) + (share / (1 + share / 100)) * 0.55
    note('Resource dependency', `${rents ? `${rents.v.toFixed(1)}% of GDP today (${rents.year})` : 'no current data'} → roughly ${after.toFixed(0)}% at full production${after > 20 ? ': highly dependent, exposed to price swings' : after > 10 ? ': noticeably dependent' : ''}`, 'calculation')
    note('Institutions', gov >= 0.5 ? 'Government effectiveness is above average, which lowers the resource-curse risk.' : gov <= -0.3 ? 'Government effectiveness is below average, which raises the resource-curse risk.' : 'Government effectiveness is about average.', 'data')
    if (r.co2) note('Climate cost if all of it is burned', `${((size * r.per * r.co2) / 1e9).toFixed(2)} billion tonnes of CO₂ (${r.co2Unit})`, 'calculation')
    else note('Environment', 'Mining affects land and water; the model has no data to put a number on it for this resource.', 'assumption')
  } else {
    const i = s.input
    const lossP = param('sup.unreplaced', 'Share of the lost supply that cannot be replaced in year one', [0.2, 0.45, 0.8], 'Depends on spare capacity elsewhere; European gas in 2022 showed large but costly substitution.')
    const gdpPer = i.product === 'Fuels' ? 1.5 : /MachElec|Chemical/.test(i.product) ? 1 : 0.7
    for (const b of i.buyers) {
      push({ iso3: b.iso3, channel: 'growth', param: lossP, scale: -b.pctGdp * i.loss * gdpPer * 0.6, profile: 'hit', start: 0, years: i.years, lag: Math.max(1, i.years), recover: 0.75 })
      push({ iso3: b.iso3, channel: 'inflation', param: lossP, scale: b.pctGdp * i.loss * gdpPer * 0.7, profile: 'rate', start: 0, years: Math.min(2, i.years) })
    }
    push({ iso3: i.supplier, channel: 'growth', param: param('sup.exporter', 'Supplier’s output lost per % of GDP in lost exports', [0.15, 0.35, 0.6], 'Part of the lost sales is redirected to other buyers; assumption.'), scale: -i.supplierPctGdp * i.loss, profile: 'hit', start: 0, years: i.years, lag: Math.max(1, i.years), recover: 0.6 })
    note('Observed trade', `${i.productLabel}, ${i.year} (WITS / UN Comtrade, reported by the importers)`, 'data')
    note('Most dependent buyers', [...i.buyers].sort((a, b) => b.pctGdp - a.pctGdp).slice(0, 6).map((b) => `${b.iso3} (${(b.share * 100).toFixed(0)}% of its imports, ${b.pctGdp.toFixed(2)}% of GDP)`).join(', '), 'data')
    note('How hard a loss bites', `× ${gdpPer} for this product`, 'assumption')
    out.focus = [i.supplier, ...[...i.buyers].sort((a, b) => b.pctGdp - a.pctGdp).slice(0, 7).map((b) => b.iso3)]
  }
  return out
}

/** Living standards, productivity and competitiveness are derived from the simulated paths (not simulated twice). */
export function derived(g: { gdp: number; population: number; labour: number; unemployment: number; exports: number }) {
  const workers = g.labour * (1 - g.unemployment / 100)
  return { living: g.gdp / g.population, productivity: g.gdp / workers, employment: workers }
}

export function validateModule(s: ModuleShock, has: (iso3: string) => boolean): void {
  const lim = (v: number, lo: number, hi: number, what: string) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what} must be between ${lo} and ${hi}.`)
  }
  const who = (c: string[] | 'world', what: string) => {
    if (c === 'world') return
    if (!Array.isArray(c) || !c.length) throw new Error(`Choose at least one country for: ${what}.`)
    const bad = c.filter((x) => !has(x))
    if (bad.length) throw new Error(`No data for ${bad.join(', ')}.`)
  }
  switch (s.module) {
    case 'policy':
      who([s.input.country], 'the policy mix')
      lim(s.input.years, 1, 30, 'Years')
      if (!LEVERS.some((l) => s.input.levers[l.id])) throw new Error('Move at least one policy slider.')
      for (const l of LEVERS) if (s.input.levers[l.id] !== undefined) lim(s.input.levers[l.id]!, l.min, l.max, l.label)
      return
    case 'technology':
      if (!TECHS.some((t) => t.id === s.input.tech)) throw new Error('Unknown technology.')
      if (!(s.input.adoption in ADOPTION)) throw new Error('Unknown adoption speed.')
      who(s.input.countries, 'the technology')
      return lim(s.input.start, 0, 29, 'Start')
    case 'disaster':
      if (!HAZARDS.some((t) => t.id === s.input.hazard)) throw new Error('Unknown hazard.')
      who(s.input.countries, 'the disaster')
      lim(s.input.severity, 0.05, 1, 'Severity')
      lim(s.input.start, 0, 29, 'Start')
      return lim(s.input.years, 1, 30, 'Years')
    case 'resource':
      if (!RESOURCES.some((t) => t.id === s.input.resource)) throw new Error('Unknown resource.')
      who([s.input.country], 'the discovery')
      lim(s.input.size, 0.001, 5000, 'Size')
      lim(s.input.price, 0.001, 1e7, 'Price')
      lim(s.input.lead, 1, 20, 'Years to production')
      return lim(s.input.life, 5, 100, 'Production life')
    case 'supply':
      who([s.input.supplier], 'the supplier')
      lim(s.input.loss, 0.05, 1, 'Loss')
      lim(s.input.years, 1, 10, 'Years')
      if (!s.input.buyers?.length) throw new Error('No observed buyers for that product.')
      return
    default:
      throw new Error('Unknown module.')
  }
}
