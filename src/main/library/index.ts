// Second Brain: a private index of the folders you authorize (Settings → System → Desktop access).
// Text is extracted with the same readers as file_read (PDF, Word, RTF, Pages, Markdown, code, text),
// split into passages, and embedded on this Mac with the same model as memory. JARVIS only ever
// reads these files: it never changes, moves or deletes anything here. Nothing leaves the device.
import { createHash } from 'node:crypto'
import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { LibraryFile, LibraryHit, LibraryStatus, MainEvent, Settings } from '@shared/types'
import type { Repos } from '../db'
import { cosine, fromBlob, toBlob } from '../ai/embeddings'
import type { MemoryService } from '../memory/service'
import type { NativeBridge } from '../integrations/native'
import { expandPath, readDocument } from '../tools/desktop'
import { ftsQuery } from '../db/client'

const DOC_EXT = new Set(['.pdf', '.docx', '.doc', '.rtf', '.pages', '.odt', '.txt', '.md', '.markdown', '.csv', '.json', '.html', '.htm', '.ts', '.tsx', '.js', '.jsx', '.py', '.swift', '.go', '.rs', '.java', '.kt', '.c', '.cc', '.cpp', '.h', '.rb', '.php', '.sh', '.yml', '.yaml', '.toml', '.sql', '.css', '.scss', '.xml', '.tex'])
const SKIP_DIR = new Set(['node_modules', '.git', '.svn', 'dist', 'build', 'out', '.next', '.cache', 'Library', '__pycache__', '.venv', 'venv', 'Pods', 'DerivedData'])
const MAX_FILES = 20_000
const MAX_BYTES = 30 * 1024 * 1024
const CHUNK = 1200
const OVERLAP = 150

export function chunkText(text: string): string[] {
  const clean = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim()
  if (!clean) return []
  const out: string[] = []
  let i = 0
  while (i < clean.length) {
    let end = Math.min(clean.length, i + CHUNK)
    if (end < clean.length) {
      // Prefer to break at a paragraph, then a sentence, inside the last third of the window.
      const window = clean.slice(i + Math.floor(CHUNK * 0.66), end)
      const p = window.lastIndexOf('\n\n')
      const s = window.search(/[.!?]\s[^.!?]*$/)
      const cut = p >= 0 ? p + 2 : s >= 0 ? s + 2 : -1
      if (cut > 0) end = i + Math.floor(CHUNK * 0.66) + cut
    }
    out.push(clean.slice(i, end).trim())
    if (end >= clean.length) break
    i = Math.max(end - OVERLAP, i + 1)
  }
  return out.filter((c) => c.length > 20)
}

export class LibraryService {
  private running: Promise<LibraryStatus> | null = null
  private lastRun: string | null = null
  private lastError: string | null = null

  constructor(
    private d: { repos: Repos; memory: MemoryService; native: NativeBridge; settings: () => Settings; homeDir: string; emit: (e: MainEvent) => void; log: (m: string, e?: unknown) => void }
  ) {}

  private get db() {
    return this.d.repos.db.$raw
  }

  folders(): string[] {
    return this.d.settings().allowedFolders.map((f) => expandPath(f, this.d.homeDir))
  }

  status(): LibraryStatus {
    const n = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n
    return {
      folders: this.folders(),
      files: n('SELECT count(*) AS n FROM doc_files WHERE error IS NULL'),
      unreadable: n('SELECT count(*) AS n FROM doc_files WHERE error IS NOT NULL'),
      passages: n('SELECT count(*) AS n FROM doc_chunks'),
      embedded: n('SELECT count(*) AS n FROM doc_chunks WHERE embedding IS NOT NULL'),
      duplicates: n('SELECT count(*) AS n FROM (SELECT sha256 FROM doc_files WHERE error IS NULL GROUP BY sha256 HAVING count(*) > 1)'),
      indexing: !!this.running,
      lastRun: this.lastRun,
      lastError: this.lastError
    }
  }

  /** Bring the index in line with the authorized folders (new, changed and removed files). */
  reindex(): Promise<LibraryStatus> {
    this.running ??= this.run().finally(() => (this.running = null))
    return this.running
  }

  private async run(): Promise<LibraryStatus> {
    const folders = this.folders()
    const seen = new Set<string>()
    const files: { path: string; folder: string }[] = []
    const walk = async (dir: string, folder: string, depth: number): Promise<void> => {
      if (files.length >= MAX_FILES || depth > 12) return
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (e.name.startsWith('.') || files.length >= MAX_FILES) continue
        const p = join(dir, e.name)
        if (e.isDirectory()) {
          if (!SKIP_DIR.has(e.name) && !e.name.endsWith('.app')) await walk(p, folder, depth + 1)
        } else if (e.isFile() && DOC_EXT.has(extname(e.name).toLowerCase())) files.push({ path: p, folder })
      }
    }
    for (const f of folders) await walk(f, f, 0)
    const known = new Map((this.db.prepare('SELECT id, path, size, mtime FROM doc_files').all() as { id: number; path: string; size: number; mtime: string }[]).map((r) => [r.path, r]))
    let done = 0
    for (const f of files) {
      seen.add(f.path)
      done++
      if (done % 10 === 0) this.d.emit({ type: 'library-progress', done, total: files.length })
      try {
        const st = await stat(f.path)
        const mtime = st.mtime.toISOString()
        const prev = known.get(f.path)
        if (prev && prev.size === st.size && prev.mtime === mtime) continue
        if (st.size > MAX_BYTES) {
          this.save(f, st.size, mtime, '', null, 0, `Larger than ${MAX_BYTES / 1024 / 1024} MB; not indexed`)
          continue
        }
        const sha256 = createHash('sha256').update(await readFile(f.path)).digest('hex')
        let text = ''
        let error: string | null = null
        try {
          text = (await readDocument(f.path, { native: this.d.native })).text
        } catch (e) {
          error = e instanceof Error ? e.message : String(e)
        }
        this.save(f, st.size, mtime, sha256, error ? null : chunkText(text), text.length, error)
      } catch (e) {
        this.d.log(`library: could not index ${f.path}`, e)
      }
      await new Promise((r) => setImmediate(r)) // keep JARVIS responsive
    }
    // Forget files that were deleted, moved, or are no longer in an authorized folder.
    for (const [path, row] of known) if (!seen.has(path)) this.db.prepare('DELETE FROM doc_files WHERE id = ?').run(row.id)
    await this.embedMissing()
    this.lastRun = new Date().toISOString()
    this.lastError = folders.length ? null : 'No folders are authorized yet.'
    this.d.emit({ type: 'library-progress', done: files.length, total: files.length })
    return this.status()
  }

  private save(f: { path: string; folder: string }, size: number, mtime: string, sha256: string, chunks: string[] | null, chars: number, error: string | null): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM doc_files WHERE path = ?').run(f.path)
      const r = this.db
        .prepare('INSERT INTO doc_files (path, folder, name, kind, size, mtime, sha256, chars, error, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(f.path, f.folder, basename(f.path), extname(f.path).slice(1).toLowerCase() || 'file', size, mtime, sha256, chars, error, new Date().toISOString())
      const ins = this.db.prepare('INSERT INTO doc_chunks (file_id, ord, text) VALUES (?, ?, ?)')
      chunks?.forEach((c, i) => ins.run(r.lastInsertRowid, i, c))
    })
    tx()
  }

  private async embedMissing(): Promise<void> {
    const model = await this.d.memory.embeddingModel()
    if (!model) return
    for (;;) {
      const rows = this.db.prepare('SELECT id, text FROM doc_chunks WHERE embedding IS NULL LIMIT 64').all() as { id: number; text: string }[]
      if (!rows.length) return
      const vecs = await model.embed(rows.map((r) => r.text))
      const up = this.db.prepare('UPDATE doc_chunks SET embedding = ? WHERE id = ?')
      this.db.transaction(() => rows.forEach((r, i) => up.run(toBlob(vecs[i]), r.id)))()
    }
  }

  /** Hybrid search: meaning (embeddings) plus exact words (full-text), best passage per file. */
  async search(query: string, limit = 8): Promise<LibraryHit[]> {
    const q = query.trim()
    if (!q) return []
    const scores = new Map<number, { score: number; text: string }>()
    const fts = ftsQuery(q)
    if (fts) {
      const rows = this.db.prepare('SELECT c.id, c.text, bm25(doc_chunks_fts) AS r FROM doc_chunks_fts JOIN doc_chunks c ON c.id = doc_chunks_fts.rowid WHERE doc_chunks_fts MATCH ? ORDER BY r LIMIT 60').all(fts) as { id: number; text: string; r: number }[]
      rows.forEach((row, i) => scores.set(row.id, { score: 0.35 * (1 - i / rows.length), text: row.text }))
    }
    const model = await this.d.memory.embeddingModel()
    if (model) {
      const qv = (await model.embedQuery([q]))[0]
      const rows = this.db.prepare('SELECT id, text, embedding FROM doc_chunks WHERE embedding IS NOT NULL').all() as { id: number; text: string; embedding: Buffer }[]
      for (const row of rows) {
        const v = fromBlob(row.embedding)
        if (!v) continue
        const sim = cosine(qv, v)
        if (sim < 0.25) continue
        const prev = scores.get(row.id)
        scores.set(row.id, { score: (prev?.score ?? 0) + 0.65 * sim, text: row.text })
      }
    }
    const byFile = new Map<number, LibraryHit>()
    const chunkFile = this.db.prepare('SELECT f.id, f.path, f.name, f.kind, f.folder FROM doc_chunks c JOIN doc_files f ON f.id = c.file_id WHERE c.id = ?')
    for (const [id, s] of [...scores].sort((a, b) => b[1].score - a[1].score).slice(0, 200)) {
      const f = chunkFile.get(id) as { id: number; path: string; name: string; kind: string; folder: string } | undefined
      if (!f || byFile.has(f.id)) continue
      byFile.set(f.id, { fileId: f.id, path: f.path, name: f.name, kind: f.kind, folder: f.folder, score: Math.round(s.score * 100) / 100, passage: s.text.slice(0, 600) })
      if (byFile.size >= limit) break
    }
    return [...byFile.values()]
  }

  duplicates(): LibraryFile[][] {
    const groups = this.db.prepare('SELECT sha256 FROM doc_files WHERE error IS NULL GROUP BY sha256 HAVING count(*) > 1 LIMIT 100').all() as { sha256: string }[]
    const q = this.db.prepare('SELECT id, path, name, kind, size, mtime, folder FROM doc_files WHERE sha256 = ? ORDER BY mtime')
    return groups.map((g) => q.all(g.sha256) as LibraryFile[])
  }

  file(id: number): LibraryFile | null {
    return (this.db.prepare('SELECT id, path, name, kind, size, mtime, folder FROM doc_files WHERE id = ?').get(id) as LibraryFile | undefined) ?? null
  }
}
