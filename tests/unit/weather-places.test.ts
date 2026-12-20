import { describe, expect, it } from 'vitest'
import type { Location } from '@shared/types'
import { MAX_PLACES, savedPlaces, withPlace } from '@shared/weather'

const at = (name: string, latitude: number): Location => ({ name, latitude, longitude: 0, timezone: 'UTC' })
const a = at('A', 1), b = at('B', 2)

describe('saved weather places', () => {
  it('includes a home city saved before multiple places existed', () => {
    expect(savedPlaces({ location: a, places: [] })).toEqual([a])
    expect(savedPlaces({ location: a, places: [b, a] })).toEqual([b, a])
  })
  it('makes the first city home, keeps home when adding more, ignores duplicates and caps the list', () => {
    const one = withPlace({ location: null, places: [] }, a)
    expect(one).toEqual({ location: a, places: [a] })
    expect(withPlace(one, b)).toEqual({ location: a, places: [a, b] })
    expect(withPlace(one, { ...a }).places).toHaveLength(1)
    const full = { location: a, places: Array.from({ length: MAX_PLACES }, (_, i) => at(`P${i}`, i + 1)) }
    expect(() => withPlace(full, at('X', 80))).toThrow('up to')
  })
})
