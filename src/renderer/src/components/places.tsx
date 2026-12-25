// Saved weather cities: the shared list, the city you are viewing, and the search box that adds one.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Moon, Sun } from 'lucide-react'
import type { Location } from '@shared/types'
import { placeKey, samePlace, savedPlaces, withPlace } from '@shared/weather'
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

/** Saves the place and returns its key (the existing one if it was already saved). */
export async function addPlace(l: Location): Promise<string | null> {
  const s = useStore.getState().settings
  if (!s) return null
  try {
    const next = withPlace(s, l)
    await updateSettings(next)
    void load.weather()
    return placeKey(next.places.find((p) => samePlace(p, l)) ?? l)
  } catch (e) {
    toast(errText(e), 'warn')
    return null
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

/** Type-ahead: suggestions appear as you type, arrows and Enter choose, Escape closes. */
export function PlaceSearch({ onAdded, autoFocus, onCancel }: { onAdded?: (key: string) => void; autoFocus?: boolean; onCancel?: () => void }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Location[] | null>(null)
  const [at, setAt] = useState(0)
  const [busy, setBusy] = useState(false)
  const turn = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const spot = results ? input.current?.getBoundingClientRect() : null
  const text = q.trim()
  // Only the newest request may fill the list, so a slow reply never replaces a later one.
  const run = (method: 'weather.suggest' | 'weather.geocode') => {
    const mine = ++turn.current
    setBusy(true)
    void call(method, text)
      .then((r) => mine === turn.current && (setResults(r), setAt(0)), (e) => mine === turn.current && toast(errText(e), 'error'))
      .finally(() => mine === turn.current && setBusy(false))
  }
  useEffect(() => {
    if (text.length < 2) {
      turn.current++
      setResults(null)
      setBusy(false)
      return
    }
    const t = setTimeout(() => run('weather.suggest'), 100)
    return () => clearTimeout(t)
  }, [text])
  const pick = (l: Location) => void addPlace(l).then((key) => key && (setQ(''), onAdded?.(key)))
  // The last row looks the text up online, for places the built-in list does not have.
  const rows = results?.length ?? 0
  const choose = (i: number) => (results && i < rows ? pick(results[i]) : run('weather.geocode'))
  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && (turn.current++, setBusy(false), setResults(null))}>
      <input
        ref={input}
        className="hud-input w-full"
        placeholder="City or town…"
        aria-label="Add a city"
        role="combobox"
        aria-expanded={!!results}
        aria-controls="place-results"
        aria-activedescendant={results ? `place-${at}` : undefined}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => text.length >= 2 && !results && run('weather.suggest')}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (results) setAt((at + (e.key === 'ArrowDown' ? 1 : rows)) % (rows + 1))
          } else if (e.key === 'Enter' && results) choose(at)
          else if (e.key === 'Escape') (setQ(''), onCancel?.())
        }}
      />
      {/* Drawn over the whole window, so no panel can cover or cut it off. */}
      {results && spot && createPortal(
        <div id="place-results" role="listbox" style={{ left: spot.left, top: spot.bottom + 4, width: spot.width, maxHeight: Math.min(340, window.innerHeight - spot.bottom - 12) }} className="fixed z-[200] overflow-y-auto rounded-sm border border-[rgba(var(--accent-rgb),0.35)] bg-[#06101d] shadow-[0_12px_32px_rgba(0,0,0,0.7)] scroll-thin" data-testid="place-results" onMouseDown={(e) => e.preventDefault()}>
          {results.map((r, i) => {
            const [name, ...rest] = r.name.split(', ')
            return (
              <button key={placeKey(r)} id={`place-${i}`} role="option" aria-selected={at === i} tabIndex={-1} className={`block w-full px-3 py-1.5 text-left ${at === i ? 'bg-accent-soft' : ''}`} onMouseEnter={() => setAt(i)} onClick={() => choose(i)}>
                <span className="block truncate text-[13px] text-ink">{name}</span>
                <span className="block truncate text-[11px] text-muted">{rest.join(', ')}</span>
              </button>
            )
          })}
          {!rows && <div className="px-3 pt-1.5 text-[12.5px] text-muted">No match for “{text}”.</div>}
          <button id={`place-${rows}`} role="option" aria-selected={at === rows} tabIndex={-1} className={`block w-full border-t border-white/[0.07] px-3 py-1.5 text-left text-[12px] text-accent ${at === rows ? 'bg-accent-soft' : ''}`} onMouseEnter={() => setAt(rows)} onClick={() => choose(rows)}>
            {busy ? 'Searching…' : 'Not here? Search online'}
          </button>
        </div>,
        document.body
      )}
    </div>
  )
}
