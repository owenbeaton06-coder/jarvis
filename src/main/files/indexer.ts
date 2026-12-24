// The indexing pipeline: find → compare with what is known → read → understand → embed. It runs in small
// asynchronous steps, only over folders you chose, and never changes a file.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, watch, type FSWatcher, type Stats } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type Database from 'better-sqlite3'
import { classify, type DocPreference } from '@shared/documents'
import { entitiesOf, excluded, extOf, sensitiveKinds, signature, topicsOf, typeOf, type FiProgress, type FiSettings, type FileType, type ReadState } from '@shared/fileintel'
import { toBlob, type Embedder } from '../ai/embeddings'
import type { NativeBridge } from '../integrations/native'
import type { FsAdapter } from './platform'
import { ReadError, readAny } from './readers'

const MAX_FILES = 150_000
const MAX_CHUNKS = 250
const CHUNK = 1200
const OVERLAP = 150
const IMAGE_BATCH = 8

export function chunkText(text: string): string[] {
  const clean = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim()
  if (!clean) return []
  const out: string[] = []
  let i = 0
  while (i < clean.length) {
    let end = Math.min(clean.length, i + CHUNK)
    if (end < clean.length) {
      // Prefer to break at a paragraph, then a sentence, then a space.
      const w = clean.slice(i, end)
      const cut = Math.max(w.lastIndexOf('\n\n'), w.lastIndexOf('. ') + 1, w.lastIndexOf('\n'))
      end = i + (cut > CHUNK * 0.5 ? cut : Math.max(w.lastIndexOf(' '), CHUNK * 0.5))
    }
    out.push(clean.slice(i, end).trim())
    if (end >= clean.length) break
    i = Math.max(end - OVERLAP, i + 1)
  }
  return out.filter((c) => c.length > 20 || out.length === 1)
}

export async function hashFile(path: string): Promise<string> {
  const h = createHash('sha256')
  for await (const c of createReadStream(path)) h.update(c as Buffer)
  return h.digest('hex')
}

export interface IndexDeps {
  db: () => Database.Database
  native: NativeBridge
  fs: FsAdapter
  folders: () => string[]
  settings: () => FiSettings
  prefs: () => DocPreference[]
  model: () => Promise<Embedder | null>
  /** Something in the index changed. */
  changed: () => void
  progress: (p: FiProgress) => void
  /** After a pass: these files are new or different (relationships are worked out here). */
  settled: (ids: number[]) => Promise<void>
  log: (m: string, e?: unknown) => void
}
interface Found { path: string; folder: string; st: Stats }
interface Known { id: number; path: string; folder: string; size: number; mtime: string; ino: string | null; state: string }

const breathe = () => new Promise<void>((r) => setImmediate(r))
const rest = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const inoOf = (st: Stats) => (st.ino ? `${st.dev}:${st.ino}` : null)

export class Indexer {
  private running: Promise<void> | null = null
  private again = false
  private stopped = false
  private paused = false
  private watchers: FSWatcher[] = []
  private watched: string[] = []
  private pending = new Set<string>()
  private debounce: NodeJS.Timeout | null = null
  private timer: NodeJS.Timeout | null = null
  private lastEmit = 0
  private cpu = { at: Date.now(), use: process.cpuUsage() }
  private state = { phase: 'idle' as FiProgress['phase'], done: 0, total: 0, current: null as string | null, started: 0, lastRun: null as string | null, lastError: null as string | null, cpu: null as number | null }

  constructor(private d: IndexDeps) {}
  private get db() {
    return this.d.db()
  }

  // ---------------------------------------------------------------- running

  start(): void {
    this.stopped = false
    this.rewatch()
    this.reschedule()
  }
  stop(): void {
    this.stopped = true
    this.paused = false
    for (const w of this.watchers) w.close()
    this.watchers = []
    this.watched = []
    if (this.timer) clearInterval(this.timer)
    if (this.debounce) clearTimeout(this.debounce)
    this.timer = this.debounce = null
  }
  get active(): boolean {
    return !!this.timer || this.watchers.length > 0
  }
  reschedule(): void {
    if (this.timer) clearInterval(this.timer)
    const min = this.d.settings().schedule
    this.timer = min > 0 && !this.stopped ? setInterval(() => this.d.folders().length && void this.reindex(), min * 60_000) : null
    this.timer?.unref?.()
  }
  pause(p: boolean): void {
    this.paused = p
    this.report(true)
  }
  watching(folder: string): boolean {
    return this.watched.includes(folder)
  }

  /** Follow changes as they happen; the scheduled check catches anything missed while asleep. */
  rewatch(): void {
    for (const w of this.watchers) w.close()
    this.watchers = []
    this.watched = []
    if (this.stopped || !this.d.settings().watch || (process.platform !== 'darwin' && process.platform !== 'win32')) return
    for (const f of this.d.folders()) {
      try {
        const w = watch(f, { recursive: true }, (_e, name) => {
          if (!name) return
          const p = join(f, name.toString())
          if (this.skip(p, f)) return
          this.pending.add(p)
          if (this.debounce) clearTimeout(this.debounce)
          this.debounce = setTimeout(() => void this.applyPending(), 1500)
        })
        w.on('error', (e) => this.d.log(`files: stopped following ${f}`, e))
        this.watchers.push(w)
        this.watched.push(f)
      } catch (e) {
        this.d.log(`files: cannot follow ${f}`, e)
      }
    }
  }

  progress(): FiProgress {
    const s = this.state
    const min = (Date.now() - s.started) / 60_000
    return { running: !!this.running, paused: this.paused, phase: this.running ? s.phase : 'idle', done: s.done, total: s.total, current: this.running ? s.current : null, perMinute: this.running && s.done > 5 && min > 0.05 ? Math.round(s.done / min) : null, cpu: s.cpu, memMb: Math.round(process.memoryUsage().rss / 1e6), lastRun: s.lastRun, lastError: s.lastError }
  }
  private report(force = false): void {
    const now = Date.now()
    if (!force && now - this.lastEmit < 400) return
    this.lastEmit = now
    if (now - this.cpu.at > 900) {
      const u = process.cpuUsage(this.cpu.use)
      this.state.cpu = Math.round(((u.user + u.system) / 1000 / (now - this.cpu.at)) * 100)
      this.cpu = { at: now, use: process.cpuUsage() }
    }
    this.d.progress(this.progress())
  }
  private phase(p: FiProgress['phase'], total = 0): void {
    Object.assign(this.state, { phase: p, done: 0, total, started: Date.now(), current: null })
    this.report(true)
  }
  private async gate(): Promise<boolean> {
    while (this.paused && !this.stopped) await rest(200)
    return !this.stopped
  }

  /** Bring the index in line with the folders you chose. A second request while one runs is done right after it. */
  reindex(): Promise<void> {
    if (this.running) {
      this.again = true
      return this.running
    }
    this.stopped = false
    return this.exclusive(async () => {
      do {
        this.again = false
        await this.full()
      } while (this.again && !this.stopped)
    })
  }
  private exclusive(fn: () => Promise<void>): Promise<void> {
    this.running = fn()
      .catch((e) => {
        this.state.lastError = e instanceof Error ? e.message : String(e)
        this.d.log('files: indexing failed', e)
      })
      .finally(() => {
        this.running = null
        this.report(true)
        this.d.changed()
        if (this.pending.size && !this.stopped) this.debounce = setTimeout(() => void this.applyPending(), 500)
      })
    return this.running
  }

  private skip(path: string, folder: string): boolean {
    const rel = path.slice(folder.length).split(/[\\/]/).filter(Boolean)
    if (rel.some((s, i) => (i < rel.length - 1 ? this.d.fs.skipDir(s) : s.startsWith('.') || s === 'Icon\r' || s.startsWith('~$')))) return true
    return excluded(path, this.d.settings().exclude, this.d.fs.ci)
  }

  private known(): Map<string, Known> {
    return new Map((this.db.prepare('SELECT id, path, folder, size, mtime, ino, state FROM doc_files').all() as Known[]).map((r) => [r.path, r]))
  }

  private async full(): Promise<void> {
    const folders = this.d.folders().sort((a, b) => a.length - b.length)
    this.phase('finding')
    const found = new Map<string, Found>()
    // Places that could not be looked into: what is known about them is kept, not treated as deleted.
    const unseen: string[] = []
    const walk = async (dir: string, folder: string, depth: number): Promise<void> => {
      if (found.size >= MAX_FILES || depth > 24 || this.stopped) return
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        unseen.push(dir)
        return
      }
      for (const e of entries) {
        const p = join(dir, e.name)
        if (this.skip(p, folder)) continue
        if (e.isDirectory()) {
          if (!this.d.fs.skipDir(e.name)) await walk(p, folder, depth + 1)
        } else if (e.isFile() && !found.has(p)) {
          try {
            found.set(p, { path: p, folder, st: await lstat(p) })
          } catch {
            unseen.push(p)
          }
          if (found.size % 200 === 0) ((this.state.done = found.size), (this.state.current = basename(dir)), this.report(), await breathe())
        }
      }
    }
    for (const f of folders) {
      if (!existsSync(f)) unseen.push(f)
      else await walk(f, f, 0)
    }
    if (this.stopped) return
    const known = this.known()
    const complete = found.size < MAX_FILES
    const gone = [...known.values()].filter((k) => !found.has(k.path) && (!folders.some((f) => this.d.fs.inside(f, k.path)) || this.skip(k.path, k.folder) || (complete && !unseen.some((u) => this.d.fs.inside(u, k.path)))))
    await this.apply([...found.values()], gone, known, folders)
    if (this.stopped) return
    this.state.lastRun = new Date().toISOString()
    this.state.lastError = !folders.length ? 'No folders are chosen yet.' : unseen.length ? `${unseen.length} place${unseen.length === 1 ? '' : 's'} could not be opened: ${unseen.slice(0, 3).map((u) => basename(u)).join(', ')}` : complete ? null : `Only the first ${MAX_FILES.toLocaleString('en-US')} files are indexed.`
    this.db.prepare("INSERT INTO fi_kv (key, value) VALUES ('lastRun', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(this.state.lastRun)
  }

  /** Changes reported by the system. */
  private async applyPending(): Promise<void> {
    if (this.running || this.stopped || !this.pending.size) return
    const paths = [...this.pending]
    this.pending.clear()
    if (paths.length > 3000) return void this.reindex()
    await this.exclusive(async () => {
      const folders = this.d.folders()
      const known = this.known()
      const found = new Map<string, Found>()
      const gone: Known[] = []
      const add = async (p: string, folder: string): Promise<void> => {
        if (this.skip(p, folder)) return
        const st = await lstat(p).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : undefined))
        if (st === undefined) return
        if (!st) {
          // Only believe it is gone when the chosen folder itself is still there (a disk may have been unplugged).
          if (existsSync(folder)) for (const k of known.values()) if (this.d.fs.inside(p, k.path)) gone.push(k)
        } else if (st.isFile()) found.set(p, { path: p, folder, st })
        else if (st.isDirectory() && !this.d.fs.skipDir(basename(p))) for (const n of await readdir(p).catch(() => [])) await add(join(p, n), folder)
      }
      for (const p of paths) {
        const folder = folders.filter((f) => this.d.fs.inside(f, p)).sort((a, b) => a.length - b.length)[0]
        if (folder && p !== folder) await add(p, folder)
      }
      await this.apply([...found.values()], [...new Set(gone)].filter((k) => !found.has(k.path)), known, folders)
    })
  }

  private event(kind: 'new' | 'modified' | 'moved' | 'deleted', path: string, from: string | null = null): void {
    this.db.prepare('INSERT INTO fi_events (at, kind, path, from_path, name) VALUES (?, ?, ?, ?, ?)').run(new Date().toISOString(), kind, path, from, basename(path))
  }
  private seeded(): string[] {
    return JSON.parse((this.db.prepare("SELECT value FROM fi_kv WHERE key = 'seeded'").get() as { value: string } | undefined)?.value ?? '[]') as string[]
  }

  private async apply(found: Found[], gone: Known[], known: Map<string, Known>, folders: string[]): Promise<void> {
    // The first look at a folder is not news: only later changes are listed as discoveries.
    const seeded = this.seeded()
    const old = new Set(seeded)
    const lost = new Map<string, Known>()
    for (const g of gone) if (g.ino) lost.set(g.ino, g)
    const work: { f: Found; prev: Known | null }[] = []
    const touched: number[] = []
    this.db.transaction(() => {
      for (const f of found) {
        const prev = known.get(f.path) ?? null
        const mtime = f.st.mtime.toISOString()
        if (prev && prev.size === f.st.size && prev.mtime === mtime && prev.state !== 'pending') {
          if (prev.folder !== f.folder) this.db.prepare('UPDATE doc_files SET folder = ? WHERE id = ?').run(f.folder, prev.id)
          continue
        }
        const from = !prev ? lost.get(inoOf(f.st) ?? '') : undefined
        if (from && from.size === f.st.size && from.mtime === mtime) {
          // The same file under another name or in another place: nothing needs to be read again.
          lost.delete(from.ino!)
          gone = gone.filter((g) => g.id !== from.id)
          this.db.prepare('UPDATE doc_files SET path = ?, folder = ?, name = ?, kind = ?, type = ? WHERE id = ?').run(f.path, f.folder, basename(f.path), extOf(f.path) || 'file', typeOf(f.path), from.id)
          this.event('moved', f.path, from.path)
          touched.push(from.id)
          continue
        }
        work.push({ f, prev })
      }
      for (const g of gone) {
        this.db.prepare('DELETE FROM doc_files WHERE id = ?').run(g.id)
        if (folders.some((x) => this.d.fs.inside(x, g.path)) && old.has(g.folder)) this.event('deleted', g.path)
      }
    })()

    const images = work.filter((w) => typeOf(w.f.path) === 'image')
    const rest_ = work.filter((w) => typeOf(w.f.path) !== 'image')
    this.phase('reading', rest_.length)
    for (const w of rest_) {
      if (!(await this.gate())) return
      this.state.current = basename(w.f.path)
      const t = Date.now()
      const id = await this.one(w.f, w.prev)
      if (id) (touched.push(id), old.has(w.f.folder) && this.event(w.prev ? (w.prev.state === 'pending' ? 'new' : 'modified') : 'new', w.f.path))
      this.state.done++
      this.report()
      await (this.d.settings().gentle ? rest(Math.min(400, (Date.now() - t) * 0.5)) : breathe())
    }
    if (images.length) {
      this.phase('images', images.length)
      for (let i = 0; i < images.length; i += IMAGE_BATCH) {
        if (!(await this.gate())) return
        const batch = images.slice(i, i + IMAGE_BATCH)
        this.state.current = basename(batch[0].f.path)
        const t = Date.now()
        touched.push(...(await this.pictures(batch, old)))
        this.state.done += batch.length
        this.report()
        await (this.d.settings().gentle ? rest(Math.min(1500, (Date.now() - t) * 0.5)) : breathe())
      }
    }
    await this.hashTwins()
    const now = this.d.folders()
    this.db.prepare("INSERT INTO fi_kv (key, value) VALUES ('seeded', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify([...new Set([...seeded.filter((s) => now.includes(s)), ...folders.filter((f) => existsSync(f))])]))
    this.db.prepare('DELETE FROM fi_events WHERE id < (SELECT max(id) - 5000 FROM fi_events)').run()
    await this.embed()
    if (this.stopped) return
    if (touched.length || gone.length) {
      this.phase('linking')
      await this.d.settled([...new Set(touched)])
    }
  }

  // ---------------------------------------------------------------- one file

  private async one(f: Found, prev: Known | null): Promise<number | null> {
    const type = typeOf(f.path)
    const s = this.d.settings()
    const base = { hash: '', text: '', state: 'ok' as ReadState, error: null as string | null, ocr: false }
    if (this.d.fs.cloudOnly(f.st)) return this.save(f, prev, { ...base, state: 'cloud', error: 'The contents are only in the cloud. Open the file once to download it.' })
    const readable = type !== 'video' && type !== 'audio'
    if (readable && f.st.size > s.maxMb * 1024 * 1024 && extOf(f.path) !== 'zip') return this.save(f, prev, { ...base, state: 'large', error: `Larger than ${s.maxMb} MB, so only its name and details are indexed.` })
    try {
      if (readable && f.st.size <= s.maxMb * 1024 * 1024) base.hash = await hashFile(f.path)
      const r = await readAny(f.path, { native: this.d.native, ocr: s.ocr })
      return this.save(f, prev, { ...base, text: r.text, ocr: r.ocr, error: null })
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return null
      const state: ReadState = e instanceof ReadError ? e.state : code === 'EACCES' || code === 'EPERM' ? 'denied' : 'corrupt'
      return this.save(f, prev, { ...base, state, error: state === 'denied' ? 'The system did not allow JARVIS to read this file.' : e instanceof Error ? e.message.slice(0, 300) : String(e) })
    }
  }

  private async pictures(batch: { f: Found; prev: Known | null }[], old: Set<string>): Promise<number[]> {
    const s = this.d.settings()
    const out: number[] = []
    const local = batch.filter((b) => !this.d.fs.cloudOnly(b.f.st) && b.f.st.size <= s.maxMb * 1024 * 1024)
    let res: { error?: string; labels?: { label: string; confidence: number }[]; text?: string; phash?: string }[] = []
    if (local.length && this.d.native.available) {
      const look = (b: typeof batch) => this.d.native.mediaAnalyze(b.map((x) => ({ path: x.f.path, kind: 'photo' as const, ocr: s.ocr }))).then((r) => r.items)
      try {
        res = await look(local)
      } catch {
        // One damaged picture must not cost the others: try them one at a time.
        for (const b of local) res.push((await look([b]).catch((): typeof res => [{ error: 'This picture is damaged.' }]))[0])
      }
    }
    for (const b of batch) {
      const i = local.indexOf(b)
      const r = i >= 0 ? res[i] : undefined
      const base = { hash: '', text: '', state: 'ok' as ReadState, error: null as string | null, ocr: false, phash: r?.phash }
      let id: number | null
      if (i < 0) id = this.save(b.f, b.prev, this.d.fs.cloudOnly(b.f.st) ? { ...base, state: 'cloud', error: 'The picture is only in the cloud. Open it once to download it.' } : { ...base, state: 'large', error: `Larger than ${s.maxMb} MB, so only its name and details are indexed.` })
      else {
        base.hash = await hashFile(b.f.path).catch(() => '')
        if (!this.d.native.available) id = this.save(b.f, b.prev, { ...base, state: 'unsupported', error: 'Reading pictures needs the JARVIS helper, which runs on a Mac.' })
        else if (!r || r.error) id = this.save(b.f, b.prev, { ...base, state: extOf(b.f.path) === 'svg' ? 'unsupported' : 'corrupt', error: extOf(b.f.path) === 'svg' ? 'Drawings (SVG) are found by name only.' : 'This picture could not be opened.' })
        else {
          const labels = (r.labels ?? []).filter((l) => l.confidence >= 0.4).map((l) => l.label.replace(/_/g, ' ')).slice(0, 8)
          const text = (r.text ?? '').trim()
          const all = [labels.length ? `Picture showing ${labels.join(', ')}.` : '', text].filter(Boolean).join('\n\n')
          id = this.save(b.f, b.prev, { ...base, text: all, ocr: !!text, labels, state: all ? 'ok' : 'no-text', error: all ? null : 'Nothing was recognised in this picture.' })
        }
      }
      if (id) (out.push(id), old.has(b.f.folder) && this.event(b.prev && b.prev.state !== 'pending' ? 'modified' : 'new', b.f.path))
    }
    return out
  }

  private save(f: Found, prev: Known | null, r: { hash: string; text: string; state: ReadState; error: string | null; ocr: boolean; phash?: string; labels?: string[] }): number | null {
    if (this.stopped) return null
    const name = basename(f.path)
    const type = typeOf(name)
    const kinds = sensitiveKinds(name, r.text)
    const withhold = kinds.length > 0 && this.d.settings().withholdSensitive
    const doc = r.state === 'ok' && !withhold
    const lang = doc && type !== 'archive' && type !== 'code' && type !== 'image'
    const ents = lang ? entitiesOf(r.text) : { people: [], organizations: [] }
    const topics = r.labels ?? (lang ? topicsOf(r.text) : [])
    const sig = lang ? signature(r.text) : null
    const chunks = doc ? chunkText(r.text).slice(0, MAX_CHUNKS) : []
    const state: ReadState = withhold && r.state === 'ok' ? 'withheld' : r.state
    let id = prev?.id ?? 0
    this.db.transaction(() => {
      const vals = [f.folder, name, extOf(name) || 'file', f.st.size, f.st.mtime.toISOString(), r.hash, r.text.length, r.error, new Date().toISOString(), type, (f.st.birthtimeMs > 0 ? f.st.birthtime : f.st.mtime).toISOString(), inoOf(f.st), categoryOf(name, type, r.text, this.d.prefs()), state, JSON.stringify(kinds), JSON.stringify(topics), JSON.stringify(ents.people), JSON.stringify(ents.organizations), sig ? Buffer.from(sig.buffer) : null, r.phash ?? null, r.ocr ? 1 : 0]
      if (id) {
        this.db.prepare('DELETE FROM doc_chunks WHERE file_id = ?').run(id)
        this.db.prepare('UPDATE doc_files SET folder = ?, name = ?, kind = ?, size = ?, mtime = ?, sha256 = ?, chars = ?, error = ?, indexed_at = ?, type = ?, created = ?, ino = ?, category = ?, state = ?, sensitive = ?, topics = ?, people = ?, orgs = ?, sig = ?, phash = ?, ocr = ? WHERE id = ?').run(...vals, id)
      } else id = Number(this.db.prepare('INSERT INTO doc_files (folder, name, kind, size, mtime, sha256, chars, error, indexed_at, type, created, ino, category, state, sensitive, topics, people, orgs, sig, phash, ocr, path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...vals, f.path).lastInsertRowid)
      const ins = this.db.prepare('INSERT INTO doc_chunks (file_id, ord, text) VALUES (?, ?, ?)')
      chunks.forEach((c, i) => ins.run(id, i, c))
    })()
    return id
  }

  /** Files too big to read are hashed only when another file has exactly the same size: only then can they be copies. */
  private async hashTwins(): Promise<void> {
    const rows = this.db.prepare("SELECT id, path FROM doc_files WHERE sha256 = '' AND size > 0 AND state NOT IN ('cloud', 'denied') AND size IN (SELECT size FROM doc_files WHERE size > 0 GROUP BY size HAVING count(*) > 1)").all() as { id: number; path: string }[]
    for (const r of rows) {
      if (!(await this.gate())) return
      this.state.current = basename(r.path)
      this.report()
      const h = await hashFile(r.path).catch(() => '')
      if (h && !this.stopped) this.db.prepare('UPDATE doc_files SET sha256 = ? WHERE id = ?').run(h, r.id)
    }
  }

  private async embed(): Promise<void> {
    const total = (this.db.prepare('SELECT count(*) AS n FROM doc_chunks WHERE embedding IS NULL').get() as { n: number }).n
    if (!total) return
    const model = await this.d.model()
    if (!model) return
    this.phase('meaning', total)
    while (await this.gate()) {
      const rows = this.db.prepare('SELECT id, text FROM doc_chunks WHERE embedding IS NULL LIMIT 32').all() as { id: number; text: string }[]
      if (!rows.length) return
      const t = Date.now()
      const v = await model.embed(rows.map((r) => r.text))
      if (this.stopped) return
      const up = this.db.prepare('UPDATE doc_chunks SET embedding = ? WHERE id = ?')
      this.db.transaction(() => rows.forEach((r, i) => up.run(toBlob(v[i]), r.id)))()
      this.state.done += rows.length
      this.report()
      if (this.d.settings().gentle) await rest(Math.min(500, (Date.now() - t) * 0.5))
    }
  }
}

/** What a file is about. Spreadsheets and slides are sorted by their subject when it is clear, not just by type. */
export function categoryOf(name: string, type: FileType, text: string, prefs: DocPreference[]): string {
  if ((type === 'pdf' || type === 'word' || type === 'text') && (/\b(?:doi\.org\/|arxiv:|doi:\s*10\.)/i.test(text.slice(0, 6000)) || (/^\s*abstract\b/im.test(text.slice(0, 8000)) && /^\s*(?:references|bibliography)\b/im.test(text)))) return 'science'
  const ext = extOf(name)
  if (type === 'spreadsheet' || type === 'presentation') {
    const c = classify({ name, ext: 'txt', text }, prefs)
    if (c.confidence >= 0.7) return c.category
  }
  return classify({ name, ext, text }, prefs).category
}
export const parentOf = dirname
