// The website's host builds from the Dockerfile and only sees what .dockerignore lets through. A file
// the Dockerfile copies but .dockerignore hides makes every deploy fail, so check the two agree.
import { existsSync, readFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import { expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')
const lines = (f: string) => readFileSync(join(root, f), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))

it('everything the Dockerfile copies exists and is let through by .dockerignore', () => {
  const rules = lines('.dockerignore')
  expect(rules[0]).toBe('*') // hidden unless listed
  const allowed = rules.filter((r) => r.startsWith('!')).map((r) => r.slice(1))
  const sources = lines('Dockerfile')
    .filter((l) => l.startsWith('COPY ') && !l.includes('--from='))
    .flatMap((l) => l.split(/\s+/).slice(1, -1))
  expect(sources).toContain('server/release-manifest.json')
  for (const s of sources) {
    expect(allowed.some((a) => a === s || s.startsWith(`${a}/`) || matchesGlob(s, a)), `${s} is hidden by .dockerignore`).toBe(true)
    if (!s.includes('*')) expect(existsSync(join(root, s)), `${s} is missing`).toBe(true)
  }
})
