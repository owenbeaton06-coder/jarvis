import { describe, expect, it } from 'vitest'
import { fetchWeather, geocode } from '../../src/main/integrations/weather'
import { fetchHeadlines } from '../../src/main/integrations/news'
import { systemSnapshot } from '../../src/main/integrations/system'
import { NativeBridge } from '../../src/main/integrations/native'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

// These hit real services (Open-Meteo, RSS feeds) and the real machine.
describe('live integrations', () => {
  it('geocodes and fetches real weather', async () => {
    const [loc] = await geocode('Toronto')
    expect(loc.name).toMatch(/Toronto/)
    const w = await fetchWeather(loc)
    expect(typeof w.temperature).toBe('number')
    expect(w.hourly.length).toBeGreaterThan(0)
    console.log(`${w.location}: ${w.temperature}°C, ${w.description}`)
  })

  it('fetches real headlines from RSS', async () => {
    const items = await fetchHeadlines(['https://feeds.bbci.co.uk/news/world/rss.xml', 'https://feeds.npr.org/1001/rss.xml'])
    expect(items.length).toBeGreaterThan(3)
    console.log(items.slice(0, 3).map((i) => `${i.source}: ${i.title}`).join('\n'))
  })

  it('reads real system metrics', async () => {
    const s = await systemSnapshot()
    expect(s.cpuCores.length).toBeGreaterThan(0)
    expect(s.memTotal).toBeGreaterThan(1e9)
    expect(s.memUsed).toBeLessThanOrEqual(s.memTotal)
    console.log({ cpu: s.cpuLoad, memGB: (s.memUsed / 1e9).toFixed(1), battery: s.battery?.percent, online: s.network.online, top: s.topProcesses[0] })
  })

  it('extracts PDF text through the native helper', async () => {
    const bridge = new NativeBridge(join(__dirname, '../../resources/bin/jarvis-native'))
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-pdf-'))
    writeFileSync(join(dir, 'a.txt'), 'Stark Industries quarterly memo.\nArc reactor output is nominal.')
    execSync(`cupsfilter "${join(dir, 'a.txt')}" > "${join(dir, 'a.pdf')}" 2>/dev/null`)
    const r = await bridge.pdfText(join(dir, 'a.pdf'))
    expect(r.pages).toBe(1)
    expect(r.text).toMatch(/Arc reactor output is nominal/)
  })
})

describe('battery source of truth', () => {
  it('parses pmset like the macOS menu bar', async () => {
    const { parsePmset } = await import('../../src/main/integrations/system')
    const a = parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t43%; charging; 3:32 remaining present: true")
    expect(a).toEqual({ source: 'ac', battery: { percent: 43, charging: true, charged: false, timeRemaining: 212 } })
    const b = parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t11%; discharging; (no estimate) present: true")
    expect(b.battery).toMatchObject({ percent: 11, charging: false, timeRemaining: null })
    expect(parsePmset("Now drawing from 'AC Power'").battery).toBeNull()
  })

  it('matches the live pmset reading and reports storage and running apps', async () => {
    const { execSync } = await import('node:child_process')
    const s = await systemSnapshot(new NativeBridge(join(__dirname, '../../resources/bin/jarvis-native')))
    const pm = execSync('pmset -g batt').toString().match(/(\d+)%/)
    if (pm) expect(Math.abs(s.battery!.percent - Number(pm[1]))).toBeLessThanOrEqual(1)
    await new Promise((r) => setTimeout(r, 1500))
    const s2 = await systemSnapshot(new NativeBridge(join(__dirname, '../../resources/bin/jarvis-native')))
    expect(s2.storage!.total).toBeGreaterThan(1e10)
    expect(s2.apps!.some((a) => a.name === 'Finder')).toBe(true)
  })
})
