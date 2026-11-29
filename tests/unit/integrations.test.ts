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
