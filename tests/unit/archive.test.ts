// ARCHIVE CENTRE: the natural-language search parser and smart categories (pure), and the service
// end to end with the real macOS media reader on real files: import, duplicate detection, metadata,
// thumbnails, HEIC previews, on-device labels, search, filters, collections, trash/restore/purge,
// authorized folders, streaming with ranges, branch access rules and the tools.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { categorize, DEFAULT_ARCHIVE_SETTINGS, parseSearch, type ArchiveSettings } from '../../src/shared/archive'
import { createRepos } from '../../src/main/db'
import { ArchiveService } from '../../src/main/archive/service'
import { LocalStorage } from '../../src/main/archive/storage'
import { NativeBridge } from '../../src/main/integrations/native'
import { archiveTools } from '../../src/main/tools/archive'
import type { MainEvent } from '../../src/shared/types'

const NOW = new Date(2026, 11, 5, 15, 0) // Sat 5 Dec 2026, local

describe('natural-language search', () => {
  it('understands the requests from the spec', () => {
    const y = parseSearch('Find the screenshot I saved yesterday.', NOW)
    expect(y.query).toMatchObject({ sources: ['screenshot'], kinds: ['photo'], addedFrom: '2026-12-04', addedTo: '2026-12-04' })
    expect(y.terms).toEqual([])
    const h = parseSearch('Show me all hockey photos.', NOW)
    expect(h.query.kinds).toEqual(['photo'])
    expect(h.terms).toEqual(['hockey', 'ice_hockey', 'puck', 'rink'])
    const v = parseSearch('Find videos longer than five minutes.', NOW)
    expect(v.query).toMatchObject({ kinds: ['video'], minDurationMs: 300_001 })
    expect(v.terms).toEqual([])
    expect(parseSearch('Show images containing cars.', NOW).terms).toEqual(['car', 'automobile', 'vehicle', 'sports_car'])
    expect(parseSearch('Find my financial screenshots.', NOW).query).toMatchObject({ categories: ['financial'], kinds: ['photo'] })
    expect(parseSearch('Find my financial screenshots.', NOW).query.sources).toBeUndefined()
    const w = parseSearch('Show everything added this week.', NOW)
    expect(w.query).toMatchObject({ addedFrom: '2026-11-30', addedTo: '2026-12-05' })
    expect(w.terms).toEqual([])
    expect(parseSearch('photos from march 2025', NOW).query).toMatchObject({ createdFrom: '2025-03-01', createdTo: '2025-03-31' })
    expect(parseSearch('golden gate bridge', NOW)).toMatchObject({ terms: ['golden', 'gate', 'bridge'], query: {} })
  })
})

describe('smart categories', () => {
  const base = { kind: 'photo' as const, name: 'IMG_1.jpg', source: 'upload' as const, labels: [], text: '' }
  it('uses metadata, on-device labels and text, and admits when it does not know', () => {
    expect(categorize({ ...base, name: 'Screenshot 2026-12-04 at 10.22.33.png', source: 'screenshot' })).toBe('screenshots')
    expect(categorize({ ...base, source: 'screenshot', text: 'Questrade  Account balance $12,410.22  Market value $9,880.10  Cash $2,530.12' })).toBe('financial')
    expect(categorize({ ...base, labels: ['ice_hockey', 'rink'] })).toBe('sports')
    expect(categorize({ ...base, labels: ['outdoor', 'car'] })).toBe('vehicles')
    expect(categorize({ ...base, labels: ['sky', 'mountain'] })).toBe('nature')
    expect(categorize({ ...base, faces: 2 })).toBe('personal')
    expect(categorize({ ...base, software: 'DALL·E 3' })).toBe('ai-generated')
    expect(categorize({ ...base, kind: 'video', name: 'clip.mov' })).toBe('videos')
    expect(categorize(base)).toBe('unknown')
  })
})

// ---------------------------------------------------------------- the service, on real files

/** A real PNG (solid colour) so ImageIO has something to read. */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const crc = (b: Buffer) => {
    let c = ~0
    for (const x of b) {
      c ^= x
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    return ~c >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}

const HEIC = '/System/Library/Desktop Pictures/iMac Blue.heic'
const MOV = '/System/Library/Wallpapers/.default/Golden Gate.mov'
const native = new NativeBridge(join(__dirname, '../../resources/bin/jarvis-native'))
const real = process.platform === 'darwin' && native.available && existsSync(HEIC) && existsSync(MOV)

function setup(settings: ArchiveSettings = structuredClone(DEFAULT_ARCHIVE_SETTINGS), dir = mkdtempSync(join(tmpdir(), 'jarvis-arc-'))) {
  const repos = createRepos(join(dir, 'a.db'))
  const events: MainEvent[] = []
  let locked = false
  const remembered: string[] = []
  const svc = new ArchiveService({
    db: repos.db,
    storage: new LocalStorage(join(dir, 'archive')),
    native,
    settings: () => settings,
    emit: (e) => events.push(e),
    log: () => undefined,
    locked: () => locked,
    remember: async (t) => (remembered.push(t), 'Remembered.')
  })
  const src = join(dir, 'src')
  mkdirSync(src, { recursive: true })
  return { dir, src, svc, repos, events, settings, remembered, lock: (v: boolean) => (locked = v) }
}

describe.skipIf(!real)('archive service (real files, real macOS media reader)', () => {
  it('imports, detects duplicates, reads metadata, makes thumbnails and analyses on-device', async () => {
    const t = setup()
    const shot = join(t.src, 'Screenshot 2026-12-04 at 10.22.33.png')
    writeFileSync(shot, png(320, 200, [20, 90, 200]))
    copyFileSync(HEIC, join(t.src, 'Blue.heic'))
    copyFileSync(MOV, join(t.src, 'Golden Gate.mov'))
    writeFileSync(join(t.src, 'notes.txt'), 'not media')
    const r = await t.svc.importPaths([shot, join(t.src, 'Blue.heic'), join(t.src, 'Golden Gate.mov'), join(t.src, 'notes.txt')])
    expect(r.added).toHaveLength(3)
    expect(r.skipped).toEqual([{ name: 'notes.txt', reason: 'unsupported type (.txt)' }])
    // The same bytes under another name are a duplicate, not a second copy.
    copyFileSync(shot, join(t.src, 'copy.png'))
    const d = await t.svc.importPaths([join(t.src, 'copy.png')])
    expect(d.added).toEqual([])
    expect(d.duplicates[0]).toMatchObject({ existingId: r.added[0], trashed: false })
    t.svc.kick()
    await t.svc.idle()
    const [s, h, v] = r.added.map((id) => t.svc.get(id)!)
    expect(s).toMatchObject({ kind: 'photo', source: 'screenshot', width: 320, height: 200, status: 'ready', hasThumb: true, hasPreview: false, category: 'screenshots', name: 'Screenshot 2026-12-04 at 10.22.33' })
    expect(h).toMatchObject({ kind: 'photo', width: 6016, height: 6016, status: 'ready', hasPreview: true, createdFromMetadata: true })
    expect(v).toMatchObject({ kind: 'video', width: 3840, height: 2160, durationMs: 60000, codec: 'hvc1', status: 'ready', hasThumb: true, analysis: 'done' })
    expect(v.labels).toContain('bridge')
    expect(t.events.some((e) => e.type === 'archive-changed')).toBe(true)
    const stats = t.svc.stats()
    expect(stats).toMatchObject({ total: 3, photos: 2, videos: 1, screenshots: 1, pending: 0, analysing: 0 })
    // One stored original per item, plus thumbnails; the user's files are untouched.
    expect(readdirSync(join(t.dir, 'archive', 'originals'), { recursive: true }).filter((f) => String(f).includes('.'))).toHaveLength(3)
    expect(existsSync(shot)).toBe(true)

    // Search: natural language, labels, filters and sorting.
    const q = (text: string, extra = {}) => t.svc.query({ text, ...extra }).items.map((i) => i.id)
    expect(q('the screenshot I saved today')).toEqual([s.id])
    expect(q('videos longer than thirty seconds')).toEqual([v.id])
    expect(q('videos longer than five minutes')).toEqual([])
    expect(q('videos longer than a minute')).toEqual([]) // exactly 1:00 is not longer
    expect(q('videos shorter than two minutes')).toEqual([v.id])
    expect(q('bridge')).toEqual([v.id])
    expect(q('golden gate')).toEqual([v.id])
    expect(q('hockey photos')).toEqual([])
    expect(t.svc.query({ sort: 'largest' }).items[0].id).toBe(v.id)
    expect(t.svc.query({ minLongEdge: 2160 }).items.map((i) => i.id).sort()).toEqual([h.id, v.id].sort())
    expect(t.svc.query({ exts: ['heic'] }).items.map((i) => i.id)).toEqual([h.id])
    expect(t.svc.query({ view: 'videos' }).total).toBe(1)

    // Organising: tags, favourites, manual category, rename, collections (no copies).
    t.svc.update(h.id, { tags: ['Wallpaper', 'blue'], favourite: true, category: 'technology', name: 'iMac blue' })
    expect(q('wallpaper')).toEqual([h.id])
    expect(t.svc.query({ view: 'favourites' }).items.map((i) => i.id)).toEqual([h.id])
    expect(t.svc.get(h.id)).toMatchObject({ category: 'technology', categoryManual: true, name: 'iMac blue', originalName: 'Blue.heic' })
    const c1 = t.svc.saveCollection({ name: 'JARVIS Designs', description: 'Looks' })
    const c2 = t.svc.saveCollection({ name: 'Personal' })
    t.svc.addToCollection(c1.id, [h.id, s.id])
    t.svc.addToCollection(c2.id, [h.id])
    expect(t.svc.get(h.id)!.collections.sort()).toEqual([c1.id, c2.id].sort())
    expect(t.svc.query({ collectionId: c1.id, text: 'screenshot' }).items.map((i) => i.id)).toEqual([s.id])
    expect(() => t.svc.saveCollection({ name: 'personal' })).toThrow(/already a collection/)
    t.svc.deleteCollection(c2.id)
    expect(t.svc.get(h.id)!.collections).toEqual([c1.id])

    // Streaming: ranges for video, thumbnails, nothing outside the archive.
    const res = await t.svc.serve(new Request(`jarvis-media://item/${v.id}/original`, { headers: { range: 'bytes=100-199' } }))
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toMatch(/^bytes 100-199\/\d+$/)
    expect((await res.arrayBuffer()).byteLength).toBe(100)
    const th = await t.svc.serve(new Request(`jarvis-media://item/${s.id}/thumb`))
    expect(th.status).toBe(200)
    expect(th.headers.get('content-type')).toBe('image/jpeg')
    expect((await t.svc.serve(new Request(`jarvis-media://item/${h.id}/display`))).headers.get('content-type')).toBe('image/jpeg')
    expect((await t.svc.serve(new Request('jarvis-media://item/999/original'))).status).toBe(404)
    expect((await t.svc.serve(new Request('jarvis-media://item/1/../../etc/passwd'))).status).toBe(404)
    t.lock(true)
    expect((await t.svc.serve(new Request(`jarvis-media://item/${s.id}/thumb`))).status).toBe(403)
    t.lock(false)

    // Trash, restore, purge (purge removes JARVIS's copy only).
    t.svc.trash([s.id])
    expect(t.svc.query({}).total).toBe(2)
    expect(t.svc.query({ view: 'trash' }).items.map((i) => i.id)).toEqual([s.id])
    expect((await t.svc.importPaths([shot])).duplicates[0]).toMatchObject({ trashed: true })
    t.svc.restore([s.id])
    expect(t.svc.query({}).total).toBe(3)
    const stored = t.svc.originalPath(s.id)
    t.svc.trash([s.id])
    expect(await t.svc.purge([s.id])).toBe(1)
    expect(existsSync(stored)).toBe(false)
    expect(existsSync(shot)).toBe(true)
    expect(t.svc.get(s.id)).toBeNull()
    expect(await t.svc.purge([h.id])).toBe(0) // not in Trash: never purged

    // Persistence: a new service on the same database sees everything.
    const again = setup(t.settings, t.dir)
    expect(again.svc.query({}).total).toBe(2)
    expect(again.svc.collections().map((c) => c.name)).toEqual(['JARVIS Designs'])
  }, 180_000)

  it('imports only from folders the user authorized, and only what is new', async () => {
    const t = setup()
    const f = t.svc.addFolder(t.src, true)
    writeFileSync(join(t.src, 'a.png'), png(40, 30, [200, 0, 0]))
    mkdirSync(join(t.src, 'sub'))
    writeFileSync(join(t.src, 'sub', 'b.png'), png(40, 30, [0, 200, 0]))
    await new Promise((r) => setTimeout(r, 3100)) // files younger than 3 s are still being written
    expect((await t.svc.scanFolder(f.id)).added).toHaveLength(2)
    expect((await t.svc.scanFolder(f.id)).added).toHaveLength(0)
    expect(t.svc.folders()[0]).toMatchObject({ imported: 2, auto: true, exists: true })
    await expect(t.svc.scanFolder(9999)).rejects.toThrow(/not authorized/)
    t.svc.removeFolder(f.id)
    expect(t.svc.query({}).total).toBe(2) // media stays
    t.svc.stop()
  }, 60_000)

  it('respects branch access, never invents media, and remembers references', async () => {
    const t = setup()
    writeFileSync(join(t.src, 'Screenshot 2026-12-01 at 09.00.00.png'), png(64, 48, [0, 0, 0]))
    const ctx = { archive: t.svc, emit: (e: MainEvent) => t.events.push(e), grantedPaths: new Set<string>(), homeDir: '/nowhere' } as never
    const tool = (n: string) => archiveTools.find((x) => x.name === n)!
    expect(String(await tool('archive_search').run({ query: 'anything', limit: 5 }, ctx))).toMatch(/Archive is empty/)
    const id = (await t.svc.importPaths([join(t.src, 'Screenshot 2026-12-01 at 09.00.00.png')])).added[0]
    t.svc.kick()
    await t.svc.idle()
    const found = await tool('archive_search').run({ query: 'screenshots', limit: 5 }, ctx)
    expect(typeof found === 'string' ? found : found.text).toMatch(new RegExp(`#${id} Screenshot 2026-12-01`))
    expect(String(await tool('archive_search').run({ query: 'hockey photos', limit: 5 }, ctx))).toMatch(/No media in the Archive matches/)
    await tool('archive_show').run({ id }, ctx)
    expect(t.events.find((e) => e.type === 'archive-open')).toEqual({ type: 'archive-open', id, ids: undefined, query: undefined })
    // Only files the user handed over can be saved by the assistant.
    expect(String(await tool('archive_save').run({ path: '/etc/hosts' }, ctx))).toMatch(/can only save files the user picked/)
    await tool('archive_remember').run({ id, note: 'This is my desk setup' }, ctx)
    expect(t.remembered[0]).toMatch(new RegExp(`^This is my desk setup\\. Archive item #${id} “Screenshot 2026-12-01 at 09\\.00\\.00”`))
    t.settings.access.assistant = false
    await expect(tool('archive_search').run({ query: 'screenshots', limit: 5 }, ctx)).rejects.toThrow(/not allowed to use the Archive/)
    t.settings.access.memory = false
    await expect(tool('archive_remember').run({ id }, ctx)).rejects.toThrow(/Memory is not allowed/)
    t.settings.access.finance = false
    await expect(tool('finance_documents').run({ query: '', withText: false, limit: 5 }, ctx)).rejects.toThrow(/Financial Intelligence is not allowed/)
  }, 60_000)
})
