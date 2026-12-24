// WORLD SIMULATOR 2 — fictional worlds. The user invents every value; the same engine then simulates them.
import { type Dataset } from '../worldsim'

export const GRID = { w: 48, h: 24 }
export interface FictionalCountry {
  id: string // X01…
  name: string
  flag: { a: string; b: string; c: string; style: 'horizontal' | 'vertical' | 'cross' | 'disc' }
  color: string
  population: number
  gdpPc: number
  currency: string
  government: 'democracy' | 'monarchy' | 'one-party state' | 'military rule' | 'federation' | 'theocracy'
  /** 0–100 */
  institutions: number
  tax: number
  military: number
  education: number
  infrastructure: number
  resources: { energy: number; minerals: number; farmland: number }
  birthRate: number
  debt: number
}
export interface World {
  name: string
  notes: string
  /** One country number per cell (0 = sea, 1 = first country…), row by row. */
  cells: number[]
  countries: FictionalCountry[]
  alliances: { name: string; members: string[] }[]
  trade: { a: string; b: string; strength: number }[]
}
export const WORLD_COLORS = ['#3987e5', '#199e70', '#c98500', '#d55181', '#9085e9', '#d95926', '#008300', '#e66767', '#45a0d2', '#a08a3a', '#7f8fa6', '#b06fd0']

/** What the growth potential of an invented country is made of (shown to the user). */
export function potential(c: FictionalCountry): number {
  const catchUp = Math.max(0, Math.log(60000 / Math.max(500, c.gdpPc))) * 0.7
  return Math.max(-1, Math.min(8, 0.6 + catchUp * (0.4 + c.institutions / 100) + (c.education - 50) / 100 + (c.infrastructure - 50) / 100 - Math.max(0, c.tax - 35) * 0.03 - Math.max(0, c.military - 4) * 0.08))
}
export function blankCountry(n: number, name = `Country ${n}`): FictionalCountry {
  const k = WORLD_COLORS[(n - 1) % WORLD_COLORS.length]
  return { id: `X${String(n).padStart(2, '0')}`, name, flag: { a: k, b: '#f4f4f4', c: '#1b2733', style: (['horizontal', 'vertical', 'cross', 'disc'] as const)[(n - 1) % 4] }, color: k, population: 2e7, gdpPc: 12000, currency: 'crown', government: 'democracy', institutions: 55, tax: 25, military: 2, education: 55, infrastructure: 55, resources: { energy: 20, minerals: 20, farmland: 40 }, birthRate: 14, debt: 50 }
}
const blob = (cells: number[], id: number, cx: number, cy: number, rx: number, ry: number, wob: number) => {
  for (let y = 0; y < GRID.h; y++)
    for (let x = 0; x < GRID.w; x++) {
      const a = Math.atan2(y - cy, x - cx)
      const k = 1 + 0.22 * Math.sin(a * 3 + wob) + 0.13 * Math.sin(a * 5 + wob * 2)
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= k * k) cells[y * GRID.w + x] = id
    }
}
/** A starting world to edit: clearly invented. kind shapes the first country. */
export function sampleWorld(kind: 'resource' | 'balanced' = 'balanced', name = 'New world', first?: string): World {
  const cells = new Array(GRID.w * GRID.h).fill(0)
  blob(cells, 1, 13, 10, 7, 6, 0.4)
  blob(cells, 2, 24, 8, 5, 5, 1.7)
  blob(cells, 3, 36, 15, 7, 5, 2.9)
  const [a, b, c] = [blankCountry(1, first ?? (kind === 'resource' ? 'Oravia' : 'Aurelia')), blankCountry(2, 'Tessmark'), blankCountry(3, 'Velune')]
  if (kind === 'resource') Object.assign(a, { gdpPc: 9000, population: 1.8e7, resources: { energy: 90, minerals: 70, farmland: 25 }, institutions: 40, education: 45, currency: 'orin', birthRate: 21 })
  else Object.assign(a, { gdpPc: 32000, population: 4.5e7, currency: 'aurel' })
  Object.assign(b, { gdpPc: 48000, population: 6e7, institutions: 80, education: 80, infrastructure: 82, resources: { energy: 5, minerals: 10, farmland: 45 }, government: 'federation', currency: 'mark', birthRate: 10 })
  Object.assign(c, { gdpPc: 3500, population: 9e7, institutions: 35, education: 35, infrastructure: 30, resources: { energy: 15, minerals: 35, farmland: 70 }, government: 'monarchy', currency: 'lune', birthRate: 28 })
  return { name, notes: '', cells, countries: [a, b, c], alliances: [{ name: 'Northern Pact', members: [a.id, b.id] }], trade: [{ a: a.id, b: b.id, strength: 2 }] }
}

export function validateWorld(w: World): void {
  if (!w.name?.trim()) throw new Error('Give the world a name.')
  if (!Array.isArray(w.cells) || w.cells.length !== GRID.w * GRID.h) throw new Error('The map is damaged.')
  if (!w.countries?.length || w.countries.length > 12) throw new Error('A world needs 1 to 12 countries.')
  const ids = new Set<string>()
  for (const [i, c] of w.countries.entries()) {
    if (!c.name?.trim()) throw new Error('Every country needs a name.')
    if (ids.has(c.id) || !/^X\d\d$/.test(c.id)) throw new Error('Two countries share the same code.')
    ids.add(c.id)
    const lim = (v: number, lo: number, hi: number, l: string) => {
      if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${c.name}: ${l} must be between ${lo.toLocaleString('en-US')} and ${hi.toLocaleString('en-US')}.`)
    }
    lim(c.population, 1000, 3e9, 'population')
    lim(c.gdpPc, 100, 300000, 'GDP per person')
    lim(c.tax, 0, 70, 'tax')
    lim(c.military, 0, 40, 'military spending')
    lim(c.birthRate, 4, 50, 'birth rate')
    lim(c.debt, 0, 300, 'debt')
    if (!w.cells.includes(i + 1)) throw new Error(`${c.name} has no territory yet. Paint some on the map.`)
  }
  if (w.cells.some((x) => x < 0 || x > w.countries.length)) throw new Error('The map mentions a country that does not exist.')
}

export function worldDataset(w: World): Dataset {
  validateWorld(w)
  const Y = new Date().getFullYear() - 1
  const flat = (v: number) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => [Y - 9 + i, v]))
  const area = (i: number) => w.cells.filter((c) => c === i + 1).length
  const countries = w.countries.map((c, i) => {
    let sx = 0
    let sy = 0
    let n = 0
    w.cells.forEach((v, k) => v === i + 1 && ((sx += k % GRID.w), (sy += Math.floor(k / GRID.w)), n++))
    return { iso3: c.id, iso2: c.id.slice(1), name: c.name, region: w.name, income: c.gdpPc > 14000 ? 'High income' : c.gdpPc > 4500 ? 'Upper middle income' : c.gdpPc > 1150 ? 'Lower middle income' : 'Low income', capital: '', lat: 70 - (sy / n / GRID.h) * 140, lon: (sx / n / GRID.w) * 360 - 180 }
  })
  const values: Dataset['values'] = {}
  const trade: NonNullable<Dataset['trade']> = {}
  w.countries.forEach((c, i) => {
    const g = potential(c)
    const gdp = c.population * c.gdpPc
    const old = Math.max(3, Math.min(28, 34 - c.birthRate * 1.2))
    const young = Math.max(12, Math.min(45, c.birthRate * 1.5))
    const inst = (c.institutions - 50) / 25
    const res = c.resources
    values[c.id] = { gdp: flat(gdp), population: flat(c.population), gdpPc: flat(c.gdpPc), gdpGrowth: flat(g), inflation: flat(Math.max(1.5, 6 - c.institutions / 20)), unemployment: flat(6), debt: flat(c.debt), tax: flat(c.tax), military: flat(c.military), birthRate: flat(c.birthRate), deathRate: flat(8), age0014: flat(young), age65: flat(old), labour: flat(((c.population * (100 - young - old)) / 100) * 0.7), exports: flat(20 + c.infrastructure / 4), imports: flat(20 + c.infrastructure / 4), fuelExp: flat(res.energy * 0.8), fuelImp: flat(Math.max(0, 25 - res.energy * 0.4)), metalExp: flat(res.minerals * 0.4), metalImp: flat(5), foodExp: flat(res.farmland * 0.35), foodImp: flat(Math.max(2, 20 - res.farmland * 0.25)), resourceRents: flat((res.energy + res.minerals) / 8), agriShare: flat(Math.max(1.5, 30 - Math.log(c.gdpPc) * 2.6) * (0.5 + res.farmland / 100)), stability: flat(inst), govEffect: flat(inst), internet: flat(Math.min(98, 15 + c.infrastructure)), secondary: flat(30 + c.education * 0.8), landArea: flat(area(i) * 100000), forest: flat(30) }
    trade[c.id] = {}
    w.countries.forEach((o, j) => {
      if (i === j) return
      const link = w.trade.find((t) => (t.a === c.id && t.b === o.id) || (t.b === c.id && t.a === o.id))?.strength ?? 1
      const ally = w.alliances.some((a) => a.members.includes(c.id) && a.members.includes(o.id)) ? 1.3 : 1
      const d = Math.max(500, Math.hypot(countries[i].lat - countries[j].lat, countries[i].lon - countries[j].lon) * 111)
      trade[c.id][o.id] = ((o.population * o.gdpPc) / d) * link * ally
    })
  })
  return { countries, values, commodity: {}, trade, fictional: true }
}
