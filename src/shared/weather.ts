import type { Location, Settings, Weather } from './types'

export const MAX_PLACES = 12
export interface PlaceWeather { key: string; weather: Weather | null; error: string | null }
export const placeKey = (l: Location): string => `${l.latitude},${l.longitude}`
export const shortName = (l: Location): string => l.name.split(',')[0]

/** Every saved weather location. `location` is the home city (it also sets local time), and is always included. */
export function savedPlaces(s: Pick<Settings, 'location' | 'places'>): Location[] {
  const seen = new Set<string>()
  const all = s.location && !s.places.some((p) => placeKey(p) === placeKey(s.location!)) ? [s.location, ...s.places] : s.places
  return all.filter((p) => !seen.has(placeKey(p)) && seen.add(placeKey(p))).slice(0, MAX_PLACES)
}
/** The same place, even when two sources give slightly different coordinates. */
export const samePlace = (a: Location, b: Location): boolean => placeKey(a) === placeKey(b) || (a.name === b.name && Math.abs(a.latitude - b.latitude) < 0.2 && Math.abs(a.longitude - b.longitude) < 0.2)
/** Add a city. The first one saved becomes home. */
export function withPlace(s: Pick<Settings, 'location' | 'places'>, l: Location): Pick<Settings, 'location' | 'places'> {
  const cur = savedPlaces(s)
  if (cur.some((p) => samePlace(p, l))) return { location: s.location ?? l, places: cur }
  if (cur.length >= MAX_PLACES) throw new Error(`You can save up to ${MAX_PLACES} cities. Remove one first.`)
  return { location: s.location ?? l, places: [...cur, l] }
}
