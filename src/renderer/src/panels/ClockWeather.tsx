import { useEffect, useState } from 'react'
import { Droplets, Search, Wind, X } from 'lucide-react'
import { shortName } from '@shared/weather'
import { Panel } from '../components/Panel'
import { PlaceSearch, removePlace, usePlaces, viewPlace, WeatherIcon } from './places'

export function ClockWeather() {
  const [now, setNow] = useState(new Date())
  const { places, active } = usePlaces()
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  const hh = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  const ss = String(now.getSeconds()).padStart(2, '0')

  return (
    <Panel title="Chronometer" code="01">
      <div className="flex items-end justify-between">
        <div>
          <div className="data text-[44px] leading-none font-light text-ink glow-text">
            {hh}
            <span className="ml-1 text-lg text-muted">{ss}</span>
          </div>
          <div className="mt-1.5 font-display text-[10.5px] tracking-[0.2em] text-muted uppercase">{now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        </div>
      </div>
      <div className="mt-3.5 border-t border-[rgba(var(--accent-rgb),0.1)] pt-3">
        <div className="mb-1.5" data-testid="chrono-search">
          {adding || !places.length ? (
            <PlaceSearch autoFocus={adding} onCancel={() => setAdding(false)} onAdded={(key) => (viewPlace(key), setAdding(false))} />
          ) : (
            <button className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-[12px] text-muted hover:bg-accent-soft hover:text-accent" onClick={() => setAdding(true)}>
              <Search size={13} /> Search another place
            </button>
          )}
        </div>
        {places.length > 0 && (
          // Every city at once, in a fixed order; the chosen one opens in place with its details.
          <div className="-mr-2 max-h-[300px] space-y-0.5 overflow-y-auto pr-2 scroll-thin" role="group" aria-label="Weather cities" data-testid="weather-switcher">
            {places.map((p) => {
              const on = p.key === active?.key
              const w = p.weather
              return (
                <div key={p.key} className={`group relative ${places.length > 1 && on ? 'rounded-sm bg-accent-soft/50 pb-2' : ''}`}>
                  {!p.home && (
                    <button className="absolute top-1.5 left-1.5 z-10 hidden rounded-sm bg-black/80 p-0.5 text-muted group-hover:block hover:text-ink focus:block" onClick={() => void removePlace(p.key)} aria-label={`Remove ${shortName(p.place)}`} title="Remove">
                      <X size={12} />
                    </button>
                  )}
                  <button onClick={() => viewPlace(p.key)} aria-pressed={on} title={p.place.name} className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left hover:bg-accent-soft">
                    <span className="w-5 shrink-0 text-accent">{w && <WeatherIcon code={w.code} isDay={w.isDay} size={on ? 20 : 16} />}</span>
                    <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{shortName(p.place)}</span>
                    <span className="data text-[11px] text-faint">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: p.place.timezone })}</span>
                    <span className={`data w-10 text-right text-ink ${on ? 'text-xl' : 'text-[14px]'}`}>{w ? `${Math.round(w.temperature)}°` : '—'}</span>
                  </button>
                  {!w && <div className={`px-1.5 text-[11.5px] ${p.error ? 'text-amber' : 'text-muted'}`}>{p.error ? `Unavailable: ${p.error}` : 'Acquiring weather…'}</div>}
                  {on && w && (
                    <div className="px-1.5">
                      <div className="data flex items-center gap-2 text-[11px] text-muted">
                        <span className="min-w-0 flex-1 truncate font-sans capitalize">{w.description}</span>
                        <span>H {Math.round(w.high)}° L {Math.round(w.low)}°</span>
                        <span className="flex items-center gap-0.5"><Droplets size={10} />{w.precipProbability}%</span>
                        <span className="flex items-center gap-0.5"><Wind size={10} />{Math.round(w.windSpeed)}</span>
                      </div>
                      <div className="mt-2 flex justify-between">
                        {w.hourly.filter((_, i) => i % 2 === 0).slice(0, 6).map((h) => (
                          <div key={h.time} className="flex flex-col items-center gap-0.5 text-muted">
                            <span className="data text-[10px]">{new Date(h.time).getHours()}h</span>
                            <WeatherIcon code={h.code} isDay={true} size={13} />
                            <span className="data text-[11px] text-ink">{Math.round(h.temperature)}°</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Panel>
  )
}
