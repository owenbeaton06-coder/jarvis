// The public build itself (dist-release, made by `npm run release`), launched in a throwaway profile:
// it starts, reports its version, has the base speech model, checks for updates against a local
// release list, and shows no errors. Skipped when no release build exists.
import { _electron as electron, expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '../..')
const exe = join(root, 'dist-release/mac-arm64/JARVIS.app/Contents/MacOS/JARVIS')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version as string
test.skip(!existsSync(exe), 'No release build (run npm run release first).')

test('the packaged release starts, has its models and finds a newer version on the website', async () => {
  // A stand-in website that says a newer version exists.
  const site = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url?.startsWith('/api/releases/latest')) return res.end(JSON.stringify({ version: '99.0.0', url: '/downloads/JARVIS-99.0.0-arm64.dmg', notes: ['Test'] }))
    res.statusCode = 404
    res.end('{}')
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  const port = (site.address() as { port: number }).port
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE' && k !== 'JARVIS_TEST_NO_LOGIN') env[k] = v
  const app = await electron.launch({ executablePath: exe, env: { ...env, JARVIS_USER_DATA: mkdtempSync(join(tmpdir(), 'jarvis-release-e2e-')), JARVIS_NO_MIC: '1', JARVIS_SERVER_URL: `http://127.0.0.1:${port}` } })
  try {
    let page = null as Awaited<ReturnType<typeof app.firstWindow>> | null
    for (let i = 0; i < 120 && !page; i++) {
      page = app.windows().find((p) => !/#(orb|command)\b/.test(p.url()) && p.url() !== 'about:blank') ?? null
      if (!page) await new Promise((r) => setTimeout(r, 250))
    }
    const errors: string[] = []
    page!.on('pageerror', (e) => errors.push(e.message))
    const info = await page!.evaluate(() => (window as any).jarvis.call('app.info')) // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(info.version).toBe(version)
    const resources = join(exe, '../../Resources')
    expect(existsSync(join(resources, 'models/ggml-base.en.bin'))).toBe(true)
    expect(existsSync(join(resources, 'models/ggml-large-v3-turbo-q5_0.bin'))).toBe(false) // the public build is the smaller one
    expect(existsSync(join(resources, 'bin/jarvis-native'))).toBe(true)
    const u = await page!.evaluate(() => (window as any).jarvis.call('app.update', true)) // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(u).toMatchObject({ current: version, latest: '99.0.0', available: true, url: `http://127.0.0.1:${port}/downloads/JARVIS-99.0.0-arm64.dmg` })
    expect(errors).toEqual([])
  } finally {
    await app.close()
    site.close()
  }
})
