import { useEffect, useState } from 'react'
import { Droplets, MapPin, Wind } from 'lucide-react'
import { shortName } from '@shared/weather'
import { Panel } from '../components/Panel'
import { openSettings } from '../state/store'
import { usePlaces, viewPlace, WeatherIcon } from './places'

export function ClockWeather() {
  const [now, setNow] = useState(new Date())
  const { places, active } = usePlaces()
  const weather = active?.weather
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
        {places.length > 1 && (
          <div className="mb-2.5 flex flex-wrap gap-1" role="group" aria-label="Weather city" data-testid="weather-switcher">
            {places.map((p) => (
              <button key={p.key} onClick={() => viewPlace(p.key)} aria-pressed={p.key === active?.key} title={p.place.name} className={`rounded-sm px-1.5 py-0.5 text-[11px] ${p.key === active?.key ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`}>
                {shortName(p.place)}
              </button>
            ))}
          </div>
        )}
        {!active ? (
          <button className="flex items-center gap-2 text-sm text-muted hover:text-accent" onClick={() => openSettings('system')}>
            <MapPin size={14} /> Set your location for live weather
          </button>
        ) : weather ? (
          <div>
            <div className="flex items-center gap-3">
              <div className="text-accent">
                <WeatherIcon code={weather.code} isDay={weather.isDay} />
              </div>
              <div className="flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="data text-2xl text-ink">{Math.round(weather.temperature)}°</span>
                  <span className="text-sm text-muted capitalize">{weather.description}</span>
                </div>
                <div className="truncate text-[11px] tracking-wide text-faint uppercase">{shortName(active.place)}</div>
              </div>
              <div className="data text-right text-[11px] leading-5 text-muted">
                <div>H {Math.round(weather.high)}° · L {Math.round(weather.low)}°</div>
                <div className="flex items-center justify-end gap-2">
                  <span className="flex items-center gap-0.5"><Droplets size={10} />{weather.precipProbability}%</span>
                  <span className="flex items-center gap-0.5"><Wind size={10} />{Math.round(weather.windSpeed)}</span>
                </div>
              </div>
            </div>
            <div className="mt-2.5 flex justify-between">
              {weather.hourly.filter((_, i) => i % 2 === 0).slice(0, 6).map((h) => (
                <div key={h.time} className="flex flex-col items-center gap-0.5 text-muted">
                  <span className="data text-[10px]">{new Date(h.time).getHours()}h</span>
                  <WeatherIcon code={h.code} isDay={true} size={13} />
                  <span className="data text-[11px] text-ink">{Math.round(h.temperature)}°</span>
                </div>
              ))}
            </div>
          </div>
        ) : active.error ? (
          <div className="text-sm text-amber">Weather unavailable: {active.error}</div>
        ) : (
          <div className="text-sm text-muted">Acquiring weather…</div>
        )}
      </div>
    </Panel>
  )
}
