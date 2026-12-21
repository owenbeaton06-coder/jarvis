// Download centre: device detection, and the release list (only real files, newest first, the update
// endpoint, published entries that point at an external host).
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { detectPlatform } from '../../src/web/site/platform'
import { compareVersions, releaseRoutes } from '../src/releases'
import { newer } from '../../src/main/update'

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0',
  chromebook: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
}

describe('device detection', () => {
  it('recommends the right install for each device', () => {
    expect(detectPlatform(UA.iphone, 'iPhone', 5)).toMatchObject({ platform: 'ios', label: 'iPhone' })
    expect(detectPlatform(UA.ipad, 'MacIntel', 5)).toMatchObject({ platform: 'ios', label: 'iPad' }) // iPadOS says "Macintosh"
    expect(detectPlatform(UA.mac, 'MacIntel', 0)).toMatchObject({ platform: 'mac' })
    expect(detectPlatform(UA.android, 'Linux armv8l', 5)).toMatchObject({ platform: 'android' })
    expect(detectPlatform(UA.windows, 'Win32', 0)).toMatchObject({ platform: 'windows' })
    expect(detectPlatform(UA.chromebook, 'Linux x86_64', 0)).toMatchObject({ platform: 'web', label: 'Chromebook' })
    expect(detectPlatform(UA.linux, 'Linux x86_64', 0)).toMatchObject({ platform: 'web' })
  })
})

describe('versions', () => {
  it('compare numerically', () => {
    expect(compareVersions('1.10.0', '1.9.2')).toBeGreaterThan(0)
    expect(compareVersions('0.3.0', '0.3.0')).toBe(0)
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBeLessThan(0)
    expect(newer('0.3.1', '0.3.0')).toBe(true)
    expect(newer('0.3.0', '0.3.0')).toBe(false)
    expect(newer('0.2.9', '0.3.0')).toBe(false)
  })
})

describe('release list', () => {
  const entry = (v: string, date: string, file: string, extra: object = {}) => ({ version: v, date, platform: 'macos', arch: 'arm64', file, size: 1, sha256: 'a'.repeat(64), minOs: '14.0', signed: false, notarized: false, notes: [`v${v}`], ...extra })
  it('lists only real files, newest first; published entries need an external url', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jarvis-rel-'))
    writeFileSync(join(dir, 'JARVIS-0.2.0-arm64.dmg'), 'x')
    writeFileSync(join(dir, 'JARVIS-0.3.0-arm64.dmg'), 'x')
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ releases: [entry('0.2.0', '2026-11-29', 'JARVIS-0.2.0-arm64.dmg'), entry('0.3.0', '2026-12-21', 'JARVIS-0.3.0-arm64.dmg'), entry('0.9.0', '2026-12-30', 'missing.dmg')] }))
    const pub = join(dir, 'published.json')
    writeFileSync(pub, JSON.stringify({ releases: [entry('0.4.0', '2027-01-10', 'JARVIS-0.4.0-arm64.dmg', { url: 'https://downloads.example/JARVIS-0.4.0-arm64.dmg' }), entry('0.5.0', '2027-02-01', 'nourl.dmg')] }))
    const app = Fastify()
    releaseRoutes(app, dir, pub)
    const list = (await app.inject('/api/releases')).json()
    expect(list.releases.map((r: { version: string }) => r.version)).toEqual(['0.4.0', '0.3.0', '0.2.0'])
    expect(list.latest.version).toBe('0.4.0')
    expect(list.byPlatform['macos-arm64'].version).toBe('0.4.0')
    expect((await app.inject('/api/releases/latest?platform=macos&arch=arm64')).json()).toMatchObject({ version: '0.4.0', url: '/downloads/JARVIS-0.4.0-arm64.dmg' })
    expect((await app.inject('/api/releases/latest?platform=windows')).statusCode).toBe(404)
    const ext = await app.inject('/downloads/JARVIS-0.4.0-arm64.dmg')
    expect(ext.statusCode).toBe(302)
    expect(ext.headers.location).toBe('https://downloads.example/JARVIS-0.4.0-arm64.dmg')
    const local = await app.inject('/downloads/JARVIS-0.3.0-arm64.dmg')
    expect(local.headers['content-type']).toBe('application/x-apple-diskimage')
    expect((await app.inject('/downloads/missing.dmg')).statusCode).toBe(404)
    expect((await app.inject('/downloads/..%2Fmanifest.json')).statusCode).toBe(404)
  })
})
