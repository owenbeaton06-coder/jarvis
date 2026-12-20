// Instant, typo-tolerant place search over the bundled GeoNames list (scripts/build-places.py).
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import type { Location } from '@shared/types'

interface Place { name: string; region: string; country: string; lat: number; lon: number; tz: string; pop: number; n: string; r: string; c: string }
export const normalize = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Fewest edits that turn `q` into the start of `name`; max + 1 when it takes more than `max`. */
export function prefixEdits(q: string, name: string, max: number): number {
  const m = Math.min(name.length, q.length + max)
  if (m < q.length - max) return max + 1
  let two: number[] = [], one = Array.from({ length: m + 1 }, (_, j) => j)
  for (let i = 1; i <= q.length; i++) {
    const row = [i]
    let low = i
    for (let j = 1; j <= m; j++) {
      const same = q[i - 1] === name[j - 1]
      let v = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (same ? 0 : 1))
      if (i > 1 && j > 1 && q[i - 1] === name[j - 2] && q[i - 2] === name[j - 1]) v = Math.min(v, two[j - 2] + 1)
      row.push(v)
      if (v < low) low = v
    }
    if (low > max) return max + 1
    two = one
    one = row
  }
  return Math.min(...one)
}
const match = (q: string, name: string): number | null => {
  if (name === q) return 0
  if (name.startsWith(q)) return 1
  if (name.includes(` ${q}`)) return 2
  const max = q.length < 4 ? 0 : Math.min(3, Math.floor(q.length / 4))
  if (!max) return null
  const d = prefixEdits(q, name, max)
  return d <= max ? 2 + d : null
}
const km = (a: { lat: number; lon: number }, b: Location) => {
  const R = Math.PI / 180, x = (a.lon - b.longitude) * R * Math.cos(((a.lat + b.latitude) / 2) * R), y = (a.lat - b.latitude) * R
  return 6371 * Math.hypot(x, y)
}

export class PlaceIndex {
  private list: Place[] | null = null
  constructor(private file: string) {}
  private places(): Place[] {
    this.list ??= gunzipSync(readFileSync(this.file)).toString('utf8').split('\n').map((l) => {
      const [name, region, country, lat, lon, tz, pop] = l.split('\t')
      return { name, region, country, lat: +lat, lon: +lon, tz, pop: +pop, n: normalize(name), r: normalize(region), c: normalize(country) }
    })
    return this.list
  }
  /** Best spelling match first, then nearer to `near`, then bigger. "douro, ontario" and "douro ontario" both work. */
  suggest(text: string, near: Location | null, limit = 8): Location[] {
    const comma = text.indexOf(',')
    const full = normalize(comma >= 0 ? text.slice(0, comma) : text)
    if (full.length < 2) return []
    const words = full.split(' ')
    const asked = comma >= 0 ? normalize(text.slice(comma + 1)).split(' ')[0] : ''
    const tail = comma < 0 && words.length > 1 && words[words.length - 1].length >= 3 ? words[words.length - 1] : ''
    const head = words.slice(0, -1).join(' ')
    const hits: [number, Place][] = []
    for (const p of this.places()) {
      if (asked && !p.r.startsWith(asked) && !p.c.startsWith(asked)) continue
      let s = match(full, p.n)
      if (tail && head.length >= 2 && (p.r.startsWith(tail) || p.c.startsWith(tail))) {
        const h = match(head, p.n)
        if (h !== null && (s === null || h < s)) s = h
      }
      if (s === null) continue
      hits.push([s + (near ? Math.min(km(p, near), 3000) / 5000 : 0) - Math.log10(p.pop + 1) * (s >= 3 ? 0.1 : 0.25), p])
    }
    const seen = new Set<string>()
    const out: Location[] = []
    for (const [, p] of hits.sort((a, b) => a[0] - b[0])) {
      const name = [p.name, p.region, p.country].filter(Boolean).join(', ')
      if (seen.has(name)) continue
      seen.add(name)
      out.push({ name, latitude: p.lat, longitude: p.lon, timezone: p.tz })
      if (out.length === limit) break
    }
    return out
  }
}
