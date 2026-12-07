// Wardrobe intelligence without AI: name garment colours, judge colour coordination of a combination
// (neutrals, monochrome, analogous, complementary), and build outfits for an occasion from the user's
// own items. It talks about colours and formality, never about how anyone looks.

export type Category = 'top' | 'outerwear' | 'bottom' | 'dress' | 'shoes' | 'accessory'
export type Formality = 'casual' | 'smart-casual' | 'business' | 'formal' | 'athletic'
export type Occasion = 'everyday' | 'work' | 'interview' | 'date' | 'party' | 'formal-event' | 'gym' | 'outdoors'

export interface WardrobeItem {
  id: number
  name: string
  category: Category
  colors: string[] // hex, dominant first
  formality: Formality
  season: 'all' | 'warm' | 'cold'
  pattern: 'solid' | 'striped' | 'checked' | 'printed' | 'other'
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6)
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)]
}

export function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

/** True for colours that pair with almost anything (black, white, greys, navy, beige, denim-ish, brown). */
export function isNeutral(hex: string): boolean {
  const [h, s, l] = rgbToHsl(hexToRgb(hex))
  if (s < 0.16 || l < 0.12 || l > 0.92) return true // greys, black, white
  if (h >= 200 && h <= 235 && l < 0.35) return true // navy
  if (h >= 20 && h <= 50 && s < 0.5) return true // beige, camel, tan, brown
  if (h >= 200 && h <= 225 && s < 0.45 && l < 0.6) return true // denim / slate
  return false
}

export function colorName(hex: string): string {
  const [h, s, l] = rgbToHsl(hexToRgb(hex))
  if (l < 0.12) return 'black'
  if (l > 0.92 && s < 0.3) return 'white'
  if (s < 0.12) return l < 0.35 ? 'charcoal' : l < 0.7 ? 'grey' : 'light grey'
  if (h >= 200 && h <= 235 && l < 0.3) return 'navy'
  if (h >= 20 && h <= 50 && s < 0.5) return l < 0.35 ? 'brown' : l < 0.65 ? 'tan' : 'beige'
  const base = h < 15 || h >= 345 ? 'red' : h < 40 ? 'orange' : h < 65 ? 'yellow' : h < 90 ? 'lime' : h < 160 ? 'green' : h < 190 ? 'teal' : h < 250 ? 'blue' : h < 290 ? 'purple' : 'pink'
  return `${l < 0.3 ? 'dark ' : l > 0.75 ? 'light ' : ''}${base}`
}

const hueDiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

export interface Harmony {
  rating: 'cohesive' | 'works' | 'bold' | 'clashing'
  scheme: string
  notes: string[]
}

/** How the colours of a combination work together (dominant colour of each item). */
export function harmony(hexes: string[]): Harmony {
  const accents = hexes.filter((c) => !isNeutral(c))
  const names = hexes.map(colorName)
  if (!accents.length) return { rating: 'cohesive', scheme: 'neutral', notes: [`All neutrals (${[...new Set(names)].join(', ')}) — easy to wear and to accessorise with one accent colour.`] }
  const hsl = accents.map((c) => rgbToHsl(hexToRgb(c)))
  if (accents.length === 1) return { rating: 'cohesive', scheme: 'neutral + one accent', notes: [`One accent colour (${colorName(accents[0])}) against neutrals — a reliable combination.`] }
  const pairs: number[] = []
  for (let i = 0; i < hsl.length; i++) for (let j = i + 1; j < hsl.length; j++) pairs.push(hueDiff(hsl[i][0], hsl[j][0]))
  const maxD = Math.max(...pairs)
  const notes: string[] = []
  const brightCount = hsl.filter(([, s, l]) => s > 0.65 && l > 0.35 && l < 0.7).length
  if (maxD < 20) return { rating: 'cohesive', scheme: 'monochrome', notes: ['Shades of one colour family — vary the lightness so the pieces don’t blend together.'] }
  if (maxD < 60) return { rating: 'works', scheme: 'analogous', notes: ['Neighbouring colours on the colour wheel — harmonious and calm.'] }
  if (maxD > 150 && maxD < 210 && accents.length === 2) {
    notes.push('Complementary colours — high contrast and eye-catching.')
    if (brightCount === 2) notes.push('Both are saturated; tone one down (or let a neutral dominate) for a more balanced look.')
    return { rating: brightCount === 2 ? 'bold' : 'works', scheme: 'complementary', notes }
  }
  if (accents.length >= 3 && brightCount >= 2) return { rating: 'clashing', scheme: 'multiple accents', notes: ['Several strong colours compete. Keep one accent and swap the others for neutrals.'] }
  return { rating: 'bold', scheme: 'contrasting', notes: ['Contrasting colours — confident; anchor them with neutral shoes or outerwear.'] }
}

const OCCASION_FORMALITY: Record<Occasion, Formality[]> = {
  everyday: ['casual', 'smart-casual'],
  work: ['smart-casual', 'business'],
  interview: ['business', 'formal'],
  date: ['smart-casual', 'casual'],
  party: ['smart-casual', 'casual', 'formal'],
  'formal-event': ['formal', 'business'],
  gym: ['athletic'],
  outdoors: ['casual', 'athletic']
}

export interface Outfit {
  items: WardrobeItem[]
  harmony: Harmony
  why: string[]
}

/** Outfits for an occasion from the user's own items (top + bottom or dress, shoes, optional outerwear). */
export function suggestOutfits(items: WardrobeItem[], occasion: Occasion, season: 'warm' | 'cold' | 'any' = 'any', max = 5): Outfit[] {
  const fit = (i: WardrobeItem) => OCCASION_FORMALITY[occasion].includes(i.formality) && (season === 'any' || i.season === 'all' || i.season === season)
  const by = (c: Category) => items.filter((i) => i.category === c && fit(i))
  const tops = by('top')
  const bottoms = by('bottom')
  const dresses = by('dress')
  const shoes = by('shoes')
  const outer = season === 'warm' ? [] : by('outerwear')
  const bases: WardrobeItem[][] = [...tops.flatMap((t) => bottoms.map((b) => [t, b])), ...dresses.map((d) => [d])]
  const out: Outfit[] = []
  for (const base of bases) {
    for (const s of shoes.length ? shoes : [null]) {
      for (const o of [null, ...outer.slice(0, 3)]) {
        const set = [...base, ...(s ? [s] : []), ...(o ? [o] : [])]
        const patterns = set.filter((i) => i.pattern !== 'solid').length
        const h = harmony(set.map((i) => i.colors[0]).filter(Boolean))
        if (h.rating === 'clashing' || patterns > 1) continue
        const why = [`Matches the ${occasion.replace('-', ' ')} dress level (${[...new Set(set.map((i) => i.formality))].join(', ')}).`, ...h.notes]
        if (!s) why.push('Add shoes from your wardrobe — none match this occasion yet.')
        if (patterns === 1) why.push('One patterned piece with solids keeps it balanced.')
        out.push({ items: set, harmony: h, why })
      }
    }
  }
  const rank = { cohesive: 0, works: 1, bold: 2, clashing: 3 }
  // Vary the suggestions: prefer combinations that don't reuse the same top/bottom.
  const sorted = out.sort((a, b) => rank[a.harmony.rating] - rank[b.harmony.rating] || b.items.length - a.items.length)
  const picked: Outfit[] = []
  const used = new Map<number, number>()
  for (const o of sorted) {
    if (o.items.some((i) => (used.get(i.id) ?? 0) >= 2 && i.category !== 'shoes')) continue
    picked.push(o)
    for (const i of o.items) used.set(i.id, (used.get(i.id) ?? 0) + 1)
    if (picked.length >= max) break
  }
  return picked
}
