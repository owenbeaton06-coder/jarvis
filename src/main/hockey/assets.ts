// HOCKEY ASSETS — logos, headshots and flags-free branding images, fetched only from the official asset
// hosts (league/club CDNs) and Wikimedia Commons, cached on disk, and served to the interface through the
// app's own jarvis-media://hockey scheme (the interface never loads remote images). Commons images carry
// their licence and author for attribution. A failed image is remembered and retried a day later; the
// interface shows a labelled fallback badge, never a substitute logo. Uploaded hockey video and its
// annotated frames are served the same way, only while JARVIS is unlocked.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type Database from 'better-sqlite3'
import { assetAllowed } from '@shared/hockeyLeagues'

export interface AssetDeps {
  db: Database.Database
  dir: string
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  now?: () => Date
  locked?: () => boolean
  log?: (m: string, e?: unknown) => void
  /** Licence lookup for Wikimedia Commons files. */
  licence?: (url: string) => Promise<{ license: string | null; attribution: string | null }>
  /** Uploaded video files and annotated frames (absolute path and type), or null. */
  videoFile?: (id: number) => { path: string; type: string } | null
  videoFrame?: (id: number, name: string) => string | null
  /** Isolated test profiles only: a local fixture host whose images may be fetched (http). */
  testHost?: string
}

const MAX_BYTES = 4 * 1024 * 1024
const DAY = 86400_000
const TYPES: Record<string, string> = { 'image/svg+xml': 'svg', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

type AssetRow = { url: string; file: string | null; type: string | null; status: string; fetched_at: string; license: string | null; attribution: string | null; source: string }

export class HockeyAssets {
  private inflight = new Map<string, Promise<AssetRow | null>>()
  private active = 0
  private queue: (() => void)[] = []
  constructor(private d: AssetDeps) {}

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
  private row(url: string): AssetRow | undefined {
    return this.d.db.prepare('SELECT * FROM hk_assets WHERE url = ?').get(url) as AssetRow | undefined
  }
  private async slot<T>(f: () => Promise<T>): Promise<T> {
    if (this.active >= 4) await new Promise<void>((r) => this.queue.push(r))
    this.active++
    try {
      return await f()
    } finally {
      this.active--
      this.queue.shift()?.()
    }
  }

  /** The cached image for a URL, fetching it when absent or older than 30 days. Null = unavailable (use the fallback). */
  private allowed(url: string): boolean {
    if (assetAllowed(url)) return true
    try {
      return !!this.d.testHost && new URL(url).host === this.d.testHost
    } catch {
      return false
    }
  }
  async image(url: string): Promise<AssetRow | null> {
    if (!this.allowed(url)) return null
    const r = this.row(url)
    const age = r ? this.now().getTime() - Date.parse(r.fetched_at) : Infinity
    if (r?.status === 'ok' && r.file && existsSync(join(this.d.dir, r.file)) && age < 30 * DAY) return r
    if (r && r.status !== 'ok' && age < DAY) return null
    let p = this.inflight.get(url)
    if (!p) {
      p = this.slot(() => this.fetchImage(url, r)).finally(() => this.inflight.delete(url))
      this.inflight.set(url, p)
    }
    return p
  }

  private record(url: string, o: { file: string | null; type: string | null; bytes: number | null; status: string; license?: string | null; attribution?: string | null }): void {
    const source = new URL(url).hostname
    this.d.db
      .prepare(
        'INSERT INTO hk_assets (url, file, type, bytes, status, source, license, attribution, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(url) DO UPDATE SET file = COALESCE(excluded.file, hk_assets.file), type = COALESCE(excluded.type, hk_assets.type), bytes = COALESCE(excluded.bytes, hk_assets.bytes), status = excluded.status, license = COALESCE(excluded.license, hk_assets.license), attribution = COALESCE(excluded.attribution, hk_assets.attribution), fetched_at = excluded.fetched_at'
      )
      .run(url, o.file, o.type, o.bytes, o.status, source, o.license ?? null, o.attribution ?? null, this.now().toISOString())
  }

  private async fetchImage(url: string, prev: AssetRow | undefined): Promise<AssetRow | null> {
    try {
      const res = await (this.d.fetch ?? fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'JARVIS-Hockey/1.0 (personal use)' } })
      // Redirects (Commons FilePath → upload.wikimedia.org) must stay on the allowed hosts.
      if (res.url && !this.allowed(res.url)) throw new Error(`redirected off the allowed hosts (${new URL(res.url).hostname})`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      const ext = TYPES[type]
      if (!ext) throw new Error(`not an image (${type || 'no type'})`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > MAX_BYTES) throw new Error('image larger than 4 MB')
      if (ext === 'svg' && /<script|on\w+\s*=|javascript:/i.test(buf.toString('utf8'))) throw new Error('SVG with active content refused')
      mkdirSync(this.d.dir, { recursive: true, mode: 0o700 })
      const file = `${createHash('sha1').update(url).digest('hex')}.${ext}`
      writeFileSync(join(this.d.dir, file), buf)
      let lic: { license: string | null; attribution: string | null } = { license: prev?.license ?? null, attribution: prev?.attribution ?? null }
      if (/wikimedia\.org/.test(url) && !lic.license && this.d.licence) lic = await this.d.licence(url).catch(() => lic)
      this.record(url, { file, type, bytes: buf.length, status: 'ok', ...lic })
      return this.row(url) ?? null
    } catch (e) {
      this.d.log?.(`hockey asset unavailable: ${url}`, e)
      // A previously cached copy keeps serving when a refresh fails.
      if (prev?.status === 'ok' && prev.file && existsSync(join(this.d.dir, prev.file))) return prev
      this.record(url, { file: null, type: null, bytes: null, status: 'missing' })
      return null
    }
  }

  /** Licence and attribution for images that need it (Commons), keyed by URL. */
  credits(urls: string[]): Record<string, { license: string | null; attribution: string | null; source: string }> {
    const out: Record<string, { license: string | null; attribution: string | null; source: string }> = {}
    for (const u of urls.slice(0, 200)) {
      const r = this.row(u)
      if (r) out[u] = { license: r.license, attribution: r.attribution, source: r.source }
    }
    return out
  }
  stats() {
    return this.d.db.prepare("SELECT count(*) AS total, sum(status = 'ok') AS ok, sum(status != 'ok') AS missing, coalesce(sum(bytes), 0) AS bytes FROM hk_assets").get() as {
      total: number
      ok: number | null
      missing: number | null
      bytes: number
    }
  }

  async serve(req: Request): Promise<Response> {
    const u = new URL(req.url)
    if (u.pathname === '/img') {
      const src = u.searchParams.get('u') ?? ''
      const r = await this.image(src)
      if (!r?.file) return new Response('Image unavailable', { status: 404 })
      const headers: Record<string, string> = { 'Content-Type': r.type ?? 'application/octet-stream', 'Cache-Control': 'private, max-age=86400' }
      if (r.type === 'image/svg+xml') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
      return fileResponse(join(this.d.dir, r.file), headers, req)
    }
    if (this.d.locked?.()) return new Response('Locked', { status: 403 })
    const v = /^\/video\/(\d+)$/.exec(u.pathname)
    if (v) {
      const f = this.d.videoFile?.(Number(v[1]))
      return f ? fileResponse(f.path, { 'Content-Type': f.type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' }, req) : new Response('Not found', { status: 404 })
    }
    const fr = /^\/frame\/(\d+)\/([\w.-]+\.(?:jpg|mp4))$/.exec(u.pathname)
    if (fr) {
      const p = this.d.videoFrame?.(Number(fr[1]), fr[2])
      return p ? fileResponse(p, { 'Content-Type': fr[2].endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' }, req) : new Response('Not found', { status: 404 })
    }
    return new Response('Not found', { status: 404 })
  }
}

/** Stream a file, honouring a single byte range (video seeking). */
export async function fileResponse(file: string, headers: Record<string, string>, req: Request): Promise<Response> {
  const st = await stat(file).catch(() => null)
  if (!st) return new Response('Missing', { status: 410 })
  const range = req.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/)
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]))
    const end = Math.min(range[1] && range[2] ? Number(range[2]) : st.size - 1, st.size - 1)
    if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } })
    start = Math.max(0, start)
    return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': String(end - start + 1) }
    })
  }
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { status: 200, headers: { ...headers, 'Content-Length': String(st.size) } })
}
