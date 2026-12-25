import { Droplets, Home, Wind, X } from 'lucide-react'
import { shortName } from '@shared/weather'
import { PlaceSearch, removePlace, usePlaces, viewPlace, WeatherIcon } from '../components/places'

/** Every saved city at once, beside the globe that carries their pins. */
export function EarthWeather() {
  const { places, active } = usePlaces()
  return (
    <aside className="cosmos-panel absolute top-3 right-3 bottom-3 z-20 flex w-[330px] flex-col p-3" data-testid="cosmos-weather-panel">
      <div className="mb-2 font-display text-[13px] tracking-[0.18em] text-white uppercase">Weather on Earth</div>
      <PlaceSearch onAdded={viewPlace} />
      <div className="mt-3 min-h-0 flex-1 space-y-1.5 overflow-y-auto scroll-thin">
        {places.map(({ key, place, home, weather: w, error }) => (
          <div key={key} className={`group relative rounded-lg border ${active?.key === key ? 'border-[#7fd4ff]/60 bg-[#7fd4ff]/10' : 'border-white/[0.08] hover:border-white/25'}`}>
            <button className="w-full px-3 py-2 text-left" onClick={() => viewPlace(key)} aria-pressed={active?.key === key} data-testid="cosmos-weather-city" title={place.name}>
              <div className="flex items-center gap-2 pr-4 text-[13px] text-white">
                <span className="truncate">{shortName(place)}</span>
                {home && <Home size={11} className="shrink-0 text-[#7fd4ff]" aria-label="Home" />}
                <span className="ml-auto shrink-0 text-[11px] text-muted tabular-nums">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: place.timezone })}</span>
              </div>
              {w ? (
                <>
                  <div className="mt-1 flex items-center gap-2 text-[#7fd4ff]">
                    <WeatherIcon code={w.code} isDay={w.isDay} size={22} />
                    <span className="text-[22px] text-white tabular-nums">{Math.round(w.temperature)}°</span>
                    <span className="truncate text-[12px] text-muted capitalize">{w.description}</span>
                  </div>
                  <div className="mt-0.5 flex gap-3 text-[11px] text-muted tabular-nums">
                    <span>H {Math.round(w.high)}° · L {Math.round(w.low)}°</span>
                    <span className="flex items-center gap-0.5"><Droplets size={10} />{w.precipProbability}%</span>
                    <span className="flex items-center gap-0.5"><Wind size={10} />{Math.round(w.windSpeed)} km/h</span>
                  </div>
                </>
              ) : (
                <div className={`mt-1 text-[12px] ${error ? 'text-amber' : 'text-muted'}`}>{error ? `Unavailable: ${error}` : 'Loading…'}</div>
              )}
            </button>
            {!home && (
              <button className="absolute top-2 right-2 text-faint opacity-0 group-hover:opacity-100 hover:text-white focus:opacity-100" onClick={() => void removePlace(key)} aria-label={`Remove ${shortName(place)}`}><X size={12} /></button>
            )}
          </div>
        ))}
        {!places.length && <div className="text-[12.5px] text-muted">Search for a city to put it on the globe. The first one becomes your home city.</div>}
      </div>
    </aside>
  )
}
