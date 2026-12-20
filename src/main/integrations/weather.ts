// Open-Meteo forecast + geocoding (no API key required; https://open-meteo.com).
import type { Location, Weather } from '@shared/types'

const CODES: Record<number, string> = {
  0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'depositing rime fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'dense drizzle', 56: 'freezing drizzle', 57: 'dense freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'heavy freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'light showers', 81: 'showers', 82: 'violent showers',
  85: 'snow showers', 86: 'heavy snow showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'severe thunderstorm with hail'
}
export const describeWeatherCode = (c: number): string => CODES[c] ?? 'unknown conditions'

export async function geocode(q: string): Promise<Location[]> {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=10&language=en&format=json&name=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`Geocoding failed (${res.status})`)
  const j = (await res.json()) as { results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number; timezone: string }[] }
  return (j.results ?? []).map((r) => ({
    name: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
    latitude: r.latitude,
    longitude: r.longitude,
    timezone: r.timezone
  }))
}

export async function fetchWeather(loc: Location): Promise<Weather> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m` +
    `&hourly=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=2`
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`Weather request failed (${res.status})`)
  const j = (await res.json()) as {
    current: { time: string; temperature_2m: number; relative_humidity_2m: number; apparent_temperature: number; is_day: number; weather_code: number; wind_speed_10m: number }
    hourly: { time: string[]; temperature_2m: number[]; weather_code: number[] }
    daily: { temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] }
  }
  const nowIdx = Math.max(0, j.hourly.time.findIndex((t) => t >= j.current.time.slice(0, 13)))
  return {
    location: loc.name,
    temperature: j.current.temperature_2m,
    apparent: j.current.apparent_temperature,
    humidity: j.current.relative_humidity_2m,
    windSpeed: j.current.wind_speed_10m,
    code: j.current.weather_code,
    description: describeWeatherCode(j.current.weather_code),
    isDay: j.current.is_day === 1,
    high: j.daily.temperature_2m_max[0],
    low: j.daily.temperature_2m_min[0],
    precipProbability: j.daily.precipitation_probability_max[0] ?? 0,
    hourly: j.hourly.time.slice(nowIdx, nowIdx + 12).map((time, i) => ({ time, temperature: j.hourly.temperature_2m[nowIdx + i], code: j.hourly.weather_code[nowIdx + i] })),
    fetchedAt: new Date().toISOString()
  }
}
