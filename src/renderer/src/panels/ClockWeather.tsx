import { useEffect, useState } from 'react'
import { Droplets, Plus, Wind, X } from 'lucide-react'
import { shortName } from '@shared/weather'
import { Panel } from '../components/Panel'
import { PlaceSearch, removePlace, usePlaces, viewPlace, WeatherIcon } from '../components/places'

/** `weatherOnly` leaves out the clock (a phone already shows one). */
export function ClockWeather({ weatherOnly }: { weatherOnly?: boolean }) {
  const [now, setNow] = useState(new Date())
  const { places, active } = usePlaces()
  const [adding, setAdding] = useState(false)
  const w = active?.weather
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  const hh = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  const ss = String(now.getSeconds()).padStart(2, '0')

  return (
    <Panel title={weatherOnly ? 'Weather' : 'Chronometer'} code={weatherOnly ? undefined : '01'}>
      <div className={weatherOnly ? 'hidden' : 'flex items-end justify-between'}>
        <div>
          <div className="data text-[44px] leading-none font-light text-ink glow-text">
            {hh}
            <span className="ml-1 text-lg text-muted">{ss}</span>
          </div>
          <div className="mt-1.5 font-display text-[10.5px] tracking-[0.2em] text-muted uppercase">{now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        </div>
      </div>
      <div className={weatherOnly ? '' : 'mt-3.5 border-t border-[rgba(var(--accent-rgb),0.1)] pt-3'}>
        {adding || !active ? (
          <div className="min-h-[92px]" data-testid="chrono-search">
            <PlaceSearch autoFocus={adding} onCancel={() => setAdding(false)} onAdded={(key) => (viewPlace(key), setAdding(false))} />
          </div>
        ) : (
          <div className="group min-h-[92px]" data-testid="chrono-city">
            <div className="flex items-center gap-2.5">
              <span className="text-accent">{w && <WeatherIcon code={w.code} isDay={w.isDay} size={24} />}</span>
              <span className="data text-2xl text-ink">{w ? `${Math.round(w.temperature)}°` : '—'}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[13px] text-ink">
                  <span className="truncate" title={active.place.name}>{shortName(active.place)}</span>
                  {!active.home && (
                    <button className="shrink-0 text-faint opacity-0 group-hover:opacity-100 hover:text-ink focus:opacity-100" onClick={() => void removePlace(active.key)} aria-label={`Remove ${shortName(active.place)}`} title="Remove"><X size={12} /></button>
                  )}
                </div>
                <div className={`truncate text-[11px] ${w || !active.error ? 'text-muted capitalize' : 'text-amber'}`} title={active.error ?? undefined}>{w ? w.description : active.error ? 'Weather unavailable' : 'Acquiring weather…'}</div>
              </div>
              {w && (
                <div className="data text-right text-[11px] leading-[17px] text-muted">
                  <div>H {Math.round(w.high)}° L {Math.round(w.low)}°</div>
                  <div className="flex items-center justify-end gap-2">
                    <span className="flex items-center gap-0.5"><Droplets size={10} />{w.precipProbability}%</span>
                    <span className="flex items-center gap-0.5"><Wind size={10} />{Math.round(w.windSpeed)}</span>
                  </div>
                </div>
              )}
            </div>
            <div className="mt-2 flex justify-between">
              {w?.hourly.filter((_, i) => i % 2 === 0).slice(0, 6).map((h) => (
                <div key={h.time} className="flex flex-col items-center gap-0.5 text-muted">
                  <span className="data text-[10px]">{new Date(h.time).getHours()}h</span>
                  <WeatherIcon code={h.code} isDay={true} size={13} />
                  <span className="data text-[11px] text-ink">{Math.round(h.temperature)}°</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {places.length > 0 && (
          <div className="mt-1.5 flex items-center justify-center" role="group" aria-label="Weather cities" data-testid="weather-switcher">
            {places.map((p) => (
              <button key={p.key} onClick={() => (viewPlace(p.key), setAdding(false))} aria-pressed={p.key === active?.key} aria-label={shortName(p.place)} title={p.place.name} className="group/dot flex h-5 w-4 items-center justify-center">
                <span className={`h-1.5 w-1.5 rounded-full transition ${p.key === active?.key ? 'scale-125 bg-accent' : 'bg-white/25 group-hover/dot:bg-white/60'}`} />
              </button>
            ))}
            <button className="ml-1 flex h-5 w-5 items-center justify-center text-muted hover:text-accent" onClick={() => setAdding(!adding)} aria-label={adding ? 'Close search' : 'Add a city'} title={adding ? 'Close' : 'Add a city'}>{adding ? <X size={13} /> : <Plus size={14} />}</button>
          </div>
        )}
      </div>
    </Panel>
  )
}
