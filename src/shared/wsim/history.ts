// WORLD SIMULATOR 2 — alternative history. The recorded path is the Maddison Project Database (2023) income
// per person and population; the alternative path changes one assumption and is speculation by construction.
import { rng, type Band } from '../worldsim'

export type LongSeries = Record<string, Record<number, number>>
export type HistoryChange =
  | { kind: 'earlier'; years: number } // the country's own later development arrives N years sooner (negative: later)
  | { kind: 'growth'; pp: number; years: number }
  | { kind: 'level'; pct: number; phase: number }
export interface HistoryInput { name: string; countries: string[]; start: number; end: number; change: HistoryChange; question?: string }
export interface HistoryResult {
  input: HistoryInput
  years: number[]
  countries: { iso3: string; recorded: (number | null)[]; observedYears: number[]; alt: Band[]; pop: (number | null)[]; gdpPct: Band }[]
  assumptions: { label: string; detail: string; kind: 'data' | 'assumption' | 'parameter' }[]
  skipped: string[]
}
export const HISTORY_PRESETS: HistoryInput[] = [
  { name: 'India takes off 25 years earlier', question: 'What if India had started its fast growth 25 years earlier?', countries: ['IND'], start: 1950, end: 2020, change: { kind: 'earlier', years: 25 } },
  { name: 'A slower Industrial Revolution in Britain', question: 'What if the Industrial Revolution developed more slowly?', countries: ['GBR'], start: 1760, end: 1913, change: { kind: 'earlier', years: -40 } },
  { name: 'No North American free trade', question: 'What if the 1989 and 1994 trade agreements never happened?', countries: ['CAN', 'MEX', 'USA'], start: 1989, end: 2018, change: { kind: 'level', pct: -1.5, phase: 15 } },
  { name: 'Computers arrive 20 years earlier', question: 'What if the microprocessor had been invented in the 1950s?', countries: ['USA', 'GBR', 'DEU', 'JPN', 'FRA', 'CAN'], start: 1955, end: 2018, change: { kind: 'growth', pp: 0.5, years: 25 } },
  { name: 'Argentina keeps its early lead', question: 'What if Argentina had not fallen behind after 1930?', countries: ['ARG'], start: 1930, end: 2018, change: { kind: 'growth', pp: 1.2, years: 60 } }
]

/** Yearly values from sparse records (log-linear between records; never beyond them). */
export function yearly(s: Record<number, number> | undefined, from: number, to: number): (number | null)[] {
  const ys = Object.keys(s ?? {}).map(Number).sort((a, b) => a - b)
  return Array.from({ length: to - from + 1 }, (_, i) => {
    const y = from + i
    if (!s || !ys.length || y < ys[0] || y > ys[ys.length - 1]) return null
    if (s[y] !== undefined) return s[y]
    const a = ys.filter((x) => x < y).pop()!
    const b = ys.find((x) => x > y)!
    return Math.exp(Math.log(s[a]) + ((Math.log(s[b]) - Math.log(s[a])) * (y - a)) / (b - a))
  })
}

export function simulateHistory(gdppc: LongSeries, pop: LongSeries, input: HistoryInput, runs = 300, seed = 42): HistoryResult {
  const { start, end, change } = input
  if (!(start < end) || end - start > 400) throw new Error('Choose a start year before the end year (at most 400 years).')
  const from = Math.max(1, start - Math.min(40, Math.round((end - start) / 3)))
  const years = Array.from({ length: end - from + 1 }, (_, i) => from + i)
  const skipped: string[] = []
  const r = rng(seed)
  // How fully the change takes hold, and how much of the gap closes again each year once it ends.
  const draws = Array.from({ length: runs }, () => ({ real: 0.35 + 0.65 * Math.sqrt(r()), fade: 0.03 * r() }))
  const countries = input.countries.flatMap((iso3) => {
    const rec = yearly(gdppc[iso3], from, end)
    const at = start - from
    if (rec[at] === null || rec.filter((x) => x !== null).length < 5) return (skipped.push(iso3), [])
    const wide = yearly(gdppc[iso3], from, end + 80)
    const lastIdx = wide.reduce<number>((a, v, i) => (v !== null ? i : a), 0)
    const late = lastIdx >= 20 ? Math.log(wide[lastIdx]! / (wide[lastIdx - 20] ?? wide[lastIdx]!)) / 20 : 0.015
    const look = (i: number): number | null => (i < 0 ? null : i <= lastIdx ? wide[i] : wide[lastIdx]! * Math.exp(late * (i - lastIdx)))
    const paths = draws.map((d) => {
      let gap = 0 // log gap between the alternative and the record
      return rec.map((v, i) => {
        if (v === null) return null
        const t = i - at
        if (t > 0) {
          if (change.kind === 'growth') gap += t <= change.years ? (change.pp / 100) * d.real : -gap * d.fade
          else if (change.kind === 'level') gap = Math.log(1 + change.pct / 100) * d.real * Math.min(1, t / Math.max(1, change.phase))
          else {
            const shift = change.years * d.real * Math.min(1, t / Math.max(10, Math.abs(change.years)))
            const lo = look(Math.floor(i + shift))
            const hi = look(Math.ceil(i + shift))
            const f = i + shift - Math.floor(i + shift)
            if (lo !== null && hi !== null) gap = Math.log(lo * (1 - f) + hi * f) - Math.log(v)
          }
        }
        return v * Math.exp(gap)
      })
    })
    const b = rec.map((v, i): Band => {
      if (v === null) return { p10: NaN, p50: NaN, p90: NaN }
      const s = paths.map((p) => p[i]!).sort((x, y) => x - y)
      return { p10: s[Math.round(0.1 * (s.length - 1))], p50: s[Math.round(0.5 * (s.length - 1))], p90: s[Math.round(0.9 * (s.length - 1))] }
    })
    const e = rec.reduce<number>((a, v, i) => (v !== null ? i : a), 0)
    const pct = (x: number) => (x / rec[e]! - 1) * 100
    return [{ iso3, recorded: rec, observedYears: Object.keys(gdppc[iso3]).map(Number).filter((y) => y >= from && y <= end), alt: b, pop: yearly(pop[iso3], from, end), gdpPct: { p10: pct(b[e].p10), p50: pct(b[e].p50), p90: pct(b[e].p90) } }]
  })
  if (!countries.length) throw new Error(`The historical database has no income record for ${input.countries.join(', ')} around ${start}. Try a later year.`)
  return {
    input,
    years,
    countries,
    skipped,
    assumptions: [
      { kind: 'data', label: 'Recorded history', detail: 'Income per person: Maddison Project Database 2023, via Our World in Data (international $, 2011 prices). Before 1950 most figures are historians’ estimates; years between records are filled by a smooth line and are not observations.' },
      { kind: 'assumption', label: 'The changed assumption', detail: change.kind === 'earlier' ? `The country’s own later path arrives ${Math.abs(change.years)} years ${change.years >= 0 ? 'sooner' : 'later'}, phased in.` : change.kind === 'growth' ? `Growth is ${change.pp} percentage points different for ${change.years} years.` : `Income settles ${change.pct}% away from the record after ${change.phase} years.` },
      { kind: 'assumption', label: 'How fully it takes hold', detail: '35% to 100%, sampled 300 times. After a growth change ends, 0–3% of the gap closes each year.' },
      { kind: 'assumption', label: 'Held as recorded', detail: 'Population, wars, borders and other countries’ history. A real change would have altered all of them in ways nobody can know.' },
      { kind: 'assumption', label: 'What this is', detail: 'The alternative line is speculation, not evidence about the past.' }
    ]
  }
}
