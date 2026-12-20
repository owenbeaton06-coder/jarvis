// Saved weather cities: the shared list, the city you are viewing, and the search box that adds one.
import { useEffect, useState } from 'react'
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Moon, Sun } from 'lucide-react'
import type { Location } from '@shared/types'
import { placeKey, savedPlaces, withPlace } from '@shared/weather'
import { call, errText } from '../lib/rpc'
import { load, toast, updateSettings, useStore } from '../state/store'

export function WeatherIcon({ code, isDay, size = 26 }: { code: number; isDay: boolean; size?: number }) {
  const p = { size, strokeWidth: 1.4 }
  if (code === 0) return isDay ? <Sun {...p} /> : <Moon {...p} />
  if (code <= 2) return <CloudSun {...p} />
  if (code === 3) return <Cloud {...p} />
  if (code <= 48) return <CloudFog {...p} />
  if (code <= 67 || (code >= 80 && code <= 82)) return <CloudRain {...p} />
  if (code <= 77 || code === 85 || code === 86) return <CloudSnow {...p} />
  return <CloudLightning {...p} />
}

/** Viewing a city never changes home: home also sets local time for the calendar and briefing. */
export const viewPlace = (key: string) => {
  localStorage.setItem('weather.place', key)
  useStore.setState({ weatherPlace: key })
}

export function usePlaces() {
  const settings = useStore((s) => s.settings)
  const data = useStore((s) => s.weather)
  const error = useStore((s) => s.weatherError)
  const picked = useStore((s) => s.weatherPlace)
  const home = settings?.location ? placeKey(settings.location) : null
  const places = (settings ? savedPlaces(settings) : []).map((place) => {
    const key = placeKey(place)
    const got = data.find((d) => d.key === key)
    return { key, place, home: key === home, weather: got?.weather ?? null, error: got?.error ?? error }
  })
  return { places, active: places.find((p) => p.key === picked) ?? places.find((p) => p.home) ?? places[0] ?? null }
}

export async function addPlace(l: Location) {
  const s = useStore.getState().settings
  if (!s) return
  try {
    await updateSettings(withPlace(s, l))
    await load.weather()
  } catch (e) {
    toast(errText(e), 'warn')
  }
}
export async function removePlace(key: string) {
  const s = useStore.getState().settings
  if (s) await updateSettings({ places: savedPlaces(s).filter((p) => placeKey(p) !== key) }).catch((e) => toast(errText(e), 'error'))
}
export async function makeHome(l: Location) {
  const s = useStore.getState().settings
  if (s) await updateSettings({ location: l, places: savedPlaces(s) }).catch((e) => toast(errText(e), 'error'))
}

export function PlaceSearch({ onAdded, autoFocus, onCancel }: { onAdded?: (key: string) => void; autoFocus?: boolean; onCancel?: () => void }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Location[] | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setResults(null), [q])
  const search = () => {
    if (!q.trim() || busy) return
    setBusy(true)
    void call('weather.geocode', q.trim()).then(setResults, (e) => toast(errText(e), 'error')).finally(() => setBusy(false))
  }
  return (
    <div>
      <div className="flex gap-2">
        <input className="hud-input min-w-0 flex-1" placeholder="City or town…" aria-label="Add a city" autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? search() : e.key === 'Escape' && onCancel?.())} />
        <button className="hud-btn" onClick={search} disabled={busy}>{busy ? 'Searching…' : 'Search'}</button>
      </div>
      {results && (
        <div className="mt-2 rounded-sm border border-[rgba(var(--accent-rgb),0.15)]" data-testid="place-results">
          {results.map((r) => (
            <button key={placeKey(r)} className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-accent-soft" onClick={() => void addPlace(r).then(() => (setQ(''), setResults(null), onAdded?.(placeKey(r))))}>
              {r.name} <span className="text-faint">· {r.timezone}</span>
            </button>
          ))}
          {!results.length && <div className="px-3 py-1.5 text-[13px] text-muted">No city found.</div>}
        </div>
      )}
    </div>
  )
}
