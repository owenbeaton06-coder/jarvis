// Second Brain: a private index of the folders you authorize (Settings → System → Desktop access).
// The index itself is File Intelligence (../files): this is the smaller face older parts of JARVIS use.
// Text is extracted with the same readers as file_read (PDF, Word, RTF, Pages, Markdown, code, text),
// split into passages, and embedded on this Mac with the same model as memory. JARVIS only ever
// reads these files: it never changes, moves or deletes anything here. Nothing leaves the device.
import type { LibraryFile, LibraryHit, LibraryStatus, MainEvent, Settings } from '@shared/types'
import type { Repos } from '../db'
import { FileIntel } from '../files/service'
import type { NativeBridge } from '../integrations/native'
import type { MemoryService } from '../memory/service'
import { expandPath } from '../tools/desktop'

export { chunkText } from '../files/indexer'

export class LibraryService {
  readonly intel: FileIntel

  constructor(private d: { repos: Repos; memory: MemoryService; native: NativeBridge; settings: () => Settings; homeDir: string; emit: (e: MainEvent) => void; log: (m: string, e?: unknown) => void; intel?: FileIntel }) {
    this.intel = d.intel ?? new FileIntel({ db: d.repos.db.$raw, native: d.native, homeDir: d.homeDir, settings: d.settings, updateSettings: () => undefined, model: () => d.memory.embeddingModel(), log: d.log })
  }

  private get db() {
    return this.d.repos.db.$raw
  }

  folders(): string[] {
    return this.d.settings().allowedFolders.map((f) => expandPath(f, this.d.homeDir))
  }

  status(): LibraryStatus {
    const p = this.intel.index.progress()
    const n = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n
    return {
      folders: this.folders(),
      files: n('SELECT count(*) AS n FROM doc_files WHERE state IN (\'ok\', \'withheld\')'),
      unreadable: n('SELECT count(*) AS n FROM doc_files WHERE state NOT IN (\'ok\', \'withheld\', \'no-text\', \'pending\')'),
      passages: n('SELECT count(*) AS n FROM doc_chunks'),
      embedded: n('SELECT count(*) AS n FROM doc_chunks WHERE embedding IS NOT NULL'),
      duplicates: n('SELECT count(*) AS n FROM (SELECT sha256 FROM doc_files WHERE sha256 <> \'\' AND size > 0 GROUP BY sha256 HAVING count(*) > 1)'),
      indexing: p.running,
      lastRun: p.lastRun,
      lastError: p.lastError
    }
  }

  /** Bring the index in line with the authorized folders (new, changed, moved and removed files). */
  async reindex(): Promise<LibraryStatus> {
    await this.intel.index.reindex()
    return this.status()
  }

  /** Hybrid search: meaning plus exact words, best passage per file. Files that look sensitive give their name only. */
  async search(query: string, limit = 8): Promise<LibraryHit[]> {
    const q = query.trim()
    if (!q) return []
    const r = await this.intel.search(q, {}, undefined, limit)
    return r.hits.map((h) => ({ fileId: h.file.id, path: h.file.path, name: h.file.name, kind: h.file.type, folder: h.file.folder, score: h.score, passage: h.file.sensitive.length ? '' : (h.passage ?? h.reasons.join('. ')) }))
  }

  duplicates(): LibraryFile[][] {
    const groups = this.db.prepare('SELECT sha256 FROM doc_files WHERE sha256 <> \'\' AND size > 0 GROUP BY sha256 HAVING count(*) > 1 LIMIT 100').all() as { sha256: string }[]
    const q = this.db.prepare('SELECT id, path, name, kind, size, mtime, folder FROM doc_files WHERE sha256 = ? ORDER BY mtime')
    return groups.map((g) => q.all(g.sha256) as LibraryFile[])
  }

  file(id: number): LibraryFile | null {
    return (this.db.prepare('SELECT id, path, name, kind, size, mtime, folder FROM doc_files WHERE id = ?').get(id) as LibraryFile | undefined) ?? null
  }
}
