// Download centre: a manifest of real, built releases (version, file, size, SHA-256, requirements,
// signing status, notes) and the files themselves. Only files named in the manifest are served.
import type { FastifyInstance } from 'fastify'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'

const release = z.object({
  version: z.string(),
  date: z.string(),
  // Only platforms with a real, tested installer are ever listed (Windows is reserved for when one exists).
  platform: z.enum(['macos', 'windows']),
  arch: z.string(),
  file: z.string().regex(/^[A-Za-z0-9._-]+$/),
  size: z.number(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  minOs: z.string(),
  signed: z.boolean(),
  notarized: z.boolean(),
  /** Optional external location (e.g. object storage); otherwise served from RELEASES_DIR. */
  url: z.string().url().optional(),
  notes: z.array(z.string())
})
export type Release = z.infer<typeof release>
const manifest = z.object({ releases: z.array(release) })

/**
 * Releases come from RELEASES_DIR/manifest.json (files served from that folder) and from the published
 * manifest kept in the repository (server/release-manifest.json), whose entries point at the installer's
 * external host with `url`. Entries without a file or a url are never listed.
 */
export function releaseRoutes(app: FastifyInstance, dir: string, published?: string): void {
  const read = (f: string): Release[] => {
    if (!existsSync(f)) return []
    try {
      return manifest.parse(JSON.parse(readFileSync(f, 'utf8'))).releases
    } catch {
      return []
    }
  }
  const load = (): Release[] => {
    const local = read(join(dir, 'manifest.json'))
    const pub = published ? read(published).filter((r) => r.url && !local.some((l) => l.file === r.file)) : []
    return [...local, ...pub]
  }
  // Newest first by date, then version, so manifest order never matters.
  const available = () =>
    load()
      .filter((r) => r.url || existsSync(join(dir, r.file)))
      .sort((a, b) => (a.date === b.date ? compareVersions(b.version, a.version) : a.date < b.date ? 1 : -1))
  app.get('/api/releases', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=300')
    const list = available()
    const byPlatform: Record<string, Release> = {}
    for (const r of list) byPlatform[`${r.platform}-${r.arch}`] ??= r
    return { latest: list.find((r) => r.platform === 'macos') ?? null, byPlatform, releases: list }
  })
  // For the apps' update check: the newest release for one platform and architecture.
  app.get('/api/releases/latest', async (req, reply) => {
    const q = req.query as { platform?: string; arch?: string }
    reply.header('Cache-Control', 'public, max-age=300')
    const r = available().find((x) => x.platform === (q.platform ?? 'macos') && (!q.arch || x.arch === q.arch))
    return r ? { version: r.version, date: r.date, file: r.file, size: r.size, sha256: r.sha256, minOs: r.minOs, notes: r.notes, url: `/downloads/${r.file}` } : reply.status(404).send({ error: 'No release for that platform yet.' })
  })
  app.get('/downloads/:file', async (req, reply) => {
    const name = basename((req.params as { file: string }).file)
    const r = load().find((x) => x.file === name)
    if (!r) return reply.status(404).send({ error: 'No such release.' })
    if (r.url) return reply.redirect(r.url, 302)
    const path = join(dir, r.file)
    if (!existsSync(path)) return reply.status(404).send({ error: 'That release file is not on this server.' })
    reply.header('Content-Type', r.file.endsWith('.dmg') ? 'application/x-apple-diskimage' : 'application/octet-stream')
    reply.header('Content-Disposition', `attachment; filename="${r.file}"`)
    reply.header('Content-Length', statSync(path).size)
    reply.header('Cache-Control', 'public, max-age=86400, immutable')
    return reply.send(createReadStream(path))
  })
}

/** Compare dotted versions numerically (1.10.0 > 1.9.2); a pre-release suffix sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const p = (v: string) => {
    const [core, pre] = v.replace(/^v/, '').split('-', 2)
    return { n: core.split('.').map((x) => Number(x) || 0), pre: pre ?? null }
  }
  const x = p(a)
  const y = p(b)
  for (let i = 0; i < Math.max(x.n.length, y.n.length); i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) - (y.n[i] ?? 0)
  return x.pre === y.pre ? 0 : x.pre === null ? 1 : y.pre === null ? -1 : x.pre < y.pre ? -1 : 1
}
