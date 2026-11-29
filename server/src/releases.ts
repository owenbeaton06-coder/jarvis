// Download centre: a manifest of real, built releases (version, file, size, SHA-256, requirements,
// signing status, notes) and the files themselves. Only files named in the manifest are served.
import type { FastifyInstance } from 'fastify'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'

const release = z.object({
  version: z.string(),
  date: z.string(),
  platform: z.enum(['macos']),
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

export function releaseRoutes(app: FastifyInstance, dir: string): void {
  const load = (): Release[] => {
    const f = join(dir, 'manifest.json')
    if (!existsSync(f)) return []
    try {
      return manifest.parse(JSON.parse(readFileSync(f, 'utf8'))).releases
    } catch {
      return []
    }
  }
  app.get('/api/releases', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=300')
    const list = load().filter((r) => r.url || existsSync(join(dir, r.file)))
    return { latest: list[0] ?? null, releases: list }
  })
  app.get('/downloads/:file', async (req, reply) => {
    const name = basename((req.params as { file: string }).file)
    const r = load().find((x) => x.file === name)
    if (!r) return reply.status(404).send({ error: 'No such release.' })
    if (r.url) return reply.redirect(r.url, 302)
    const path = join(dir, r.file)
    if (!existsSync(path)) return reply.status(404).send({ error: 'That release file is not on this server.' })
    reply.header('Content-Type', 'application/x-apple-diskimage')
    reply.header('Content-Disposition', `attachment; filename="${r.file}"`)
    reply.header('Content-Length', statSync(path).size)
    reply.header('Cache-Control', 'public, max-age=86400, immutable')
    return reply.send(createReadStream(path))
  })
}
