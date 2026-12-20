import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PlaceIndex, prefixEdits } from '../../src/main/integrations/places'

const index = new PlaceIndex(join(import.meta.dirname, '../../resources/places.tsv.gz'))
const toronto = { name: 'Toronto, Ontario, Canada', latitude: 43.7, longitude: -79.42, timezone: 'America/Toronto' }
const top = (q: string, near: typeof toronto | null = toronto) => index.suggest(q, near)[0]?.name

describe('place suggestions', () => {
  it('finds misspelt and half-typed names, nearest first', () => {
    for (const q of ['deuro doumer', 'douro dum', 'Douro-Dummer', 'duoro dummer', 'deuro doumer ontario', 'douro dumer, on']) expect(top(q), q).toBe('Douro-Dummer, Ontario, Canada')
    expect(top('gravenhurts')).toBe('Gravenhurst, Ontario, Canada')
    expect(top('bobcaygon')).toBe('Bobcaygeon, Ontario, Canada')
    expect(top('torono')).toContain('Ontario')
  })
  it('still finds far away and accented places', () => {
    expect(top('tokyo')).toContain('Japan')
    expect(index.suggest('montreal', toronto)[0].name).toMatch(/^Montr[eé]al, Quebec/)
    expect(index.suggest('paris', toronto).slice(0, 2).map((l) => l.name)).toEqual(['Paris, Ontario, Canada', 'Paris, Île-de-France, France'])
    expect(top('paris, france')).toBe('Paris, Île-de-France, France')
    expect(top('london', null)).toContain('United Kingdom')
  })
  it('gives nothing for nonsense or one letter, and is quick enough to run on each keystroke', () => {
    expect(index.suggest('xqzvkwjp', toronto)).toEqual([])
    expect(index.suggest('d', toronto)).toEqual([])
    const t = performance.now()
    for (let i = 0; i < 5; i++) index.suggest('deuro doumer', toronto)
    expect((performance.now() - t) / 5).toBeLessThan(400)
    console.log('ms per search', Math.round((performance.now() - t) / 5))
  })
  it('counts swapped letters as one edit', () => {
    expect(prefixEdits('gravenhurts', 'gravenhurst', 2)).toBe(1)
    expect(prefixEdits('abc', 'xyz', 1)).toBe(2)
  })
})
