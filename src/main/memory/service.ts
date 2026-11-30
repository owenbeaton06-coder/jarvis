// Long-term memory: hybrid (keyword + semantic) retrieval, episodic recall,
// sensitivity screening, expiry and usage tracking. All on-device.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Episode, Memory, MemoryCategory } from '@shared/types'
import type { Repos } from '../db'
import { DEFAULT_EMBED, Embedder, cosine, fromBlob, toBlob } from '../ai/embeddings'

export const MEMORY_CATEGORIES: MemoryCategory[] = ['preference', 'habit', 'person', 'project', 'decision', 'objective', 'workflow', 'instruction', 'fact', 'general']

/** Never stored, even with approval: credentials and payment/identity numbers. */
const SECRET = /(password|passcode|passwd|\bpin\b|api[ _-]?key|secret key|access token|refresh token|\bsk-[a-z0-9]{8,}|\b(?:\d[ -]?){13,19}\b|\b\d{3}-\d{2}-\d{4}\b|\b\d{3}[ -]\d{3}[ -]\d{3}\b)/i
/** Personal but legitimate: stored only after the user approves it in the review queue. */
const SENSITIVE: [RegExp, string][] = [
  [/\b(diagnos\w*|medication|prescri\w*|therap(y|ist)|illness|disease|disorder|surgery|pregnan\w*|mental health|depress\w*|anxiety|adhd|allerg\w*)\b/i, 'health'],
  [/\b(salary|income|bank|account (number|balance)|debt|loan|mortgage|credit score|net worth|tax return)\b/i, 'financial'],
  [/\b(home address|lives at|\d{1,5} [a-z]+ (street|st|avenue|ave|road|rd|drive|dr|crescent|blvd)\b|postal code|zip code)\b/i, 'address'],
  [/(\+?1[ .-]?)?\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/, 'phone number'],
  [/\b(date of birth|born on|birthdate)\b/i, 'date of birth'],
  [/\b(religio\w*|sexual\w*|orientation|political (views|party)|criminal|arrest\w*|lawsuit|immigration status|passport|driver'?s licen[cs]e)\b/i, 'personal category']
]

export function screen(content: string): { secret: boolean; sensitive: string | null } {
  if (SECRET.test(content)) return { secret: true, sensitive: null }
  for (const [re, label] of SENSITIVE) if (re.test(content)) return { secret: false, sensitive: label }
  return { secret: false, sensitive: null }
}

/** "today" → end of the local day; "week" → seven days out; ISO strings pass through. */
export function resolveExpiry(expires: string | null | undefined, now = new Date()): string | null {
  if (!expires || expires === 'never') return null
  if (expires === 'today') {
    const d = new Date(now)
    d.setHours(23, 59, 59, 999)
    return d.toISOString()
  }
  if (expires === 'week') return new Date(now.getTime() + 7 * 86400_000).toISOString()
  const t = Date.parse(expires)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export type SaveResult =
  | { status: 'saved'; memory: Memory }
  | { status: 'pending'; memory: Memory; reason: string }
  | { status: 'duplicate'; memory: Memory }
  | { status: 'rejected'; reason: string }

export interface SaveOptions {
  category?: string
  source: Memory['source']
  conversationId?: number | null
  importance?: number
  expires?: string | null
  /** The user explicitly approved storing this exact text (skips the sensitivity queue). */
  approved?: boolean
}

export interface Recall {
  memories: (Memory & { score: number })[]
  episodes: (Episode & { score: number })[]
}

export class MemoryService {
  private embedder: Promise<Embedder | null> | null = null
  private indexing: Promise<void> = Promise.resolve()
  embedError: string | null = null

  constructor(
    private repos: Repos,
    private modelDir: string,
    private opts: { askBeforeSensitive: () => boolean; log?: (m: string, e?: unknown) => void; /** Plan limit on stored memories (-1 or absent = unlimited). */ maxMemories?: () => number }
  ) {}

  /** Lazily load the on-device embedding model; null (keyword-only) when unavailable. */
  private model(): Promise<Embedder | null> {
    if (!this.embedder) {
      const file = join(this.modelDir, DEFAULT_EMBED.model)
      this.embedder = existsSync(file)
        ? Embedder.create(this.modelDir).catch((e) => {
            this.embedError = e instanceof Error ? e.message : String(e)
            this.opts.log?.('embedding model failed to load', e)
            return null
          })
        : Promise.resolve(((this.embedError = 'Embedding model not downloaded (run npm run models)'), null))
    }
    return this.embedder
  }

  /** The shared on-device embedding model (also used by the Second Brain document index). */
  embeddingModel(): Promise<Embedder | null> {
    return this.model()
  }

  async semanticAvailable(): Promise<boolean> {
    return !!(await this.model())
  }

  private async embedOne(text: string): Promise<Float32Array | null> {
    const m = await this.model()
    if (!m) return null
    return (await m.embedQuery([text]))[0]
  }

  /** Embed anything stored without a vector (new, edited, or pre-upgrade rows). */
  index(): Promise<void> {
    this.indexing = this.indexing.then(async () => {
      const m = await this.model()
      if (!m) return
      for (;;) {
        const mem = this.repos.memories.missingEmbeddings(64)
        const eps = this.repos.episodes.missingEmbeddings(64)
        if (!mem.length && !eps.length) return
        if (mem.length) {
          const v = await m.embed(mem.map((x) => x.content))
          mem.forEach((x, i) => this.repos.memories.setEmbedding(x.id, toBlob(v[i])))
        }
        if (eps.length) {
          const v = await m.embed(eps.map((x) => x.text))
          eps.forEach((x, i) => this.repos.episodes.setEmbedding(x.id, toBlob(v[i])))
        }
      }
    }).catch((e) => this.opts.log?.('memory indexing failed', e))
    return this.indexing
  }

  async save(content: string, o: SaveOptions): Promise<SaveResult> {
    const text = content.trim()
    if (text.length < 3) return { status: 'rejected', reason: 'Too short to be a memory.' }
    const s = screen(text)
    if (s.secret) return { status: 'rejected', reason: 'It looks like a password, key or account number. Those are never stored in memory; use the macOS Keychain instead.' }
    const dupe = await this.findDuplicate(text)
    if (dupe) return { status: 'duplicate', memory: dupe }
    const max = this.opts.maxMemories?.() ?? -1
    if (max >= 0 && this.repos.memories.count() >= max) return { status: 'rejected', reason: `Your plan keeps up to ${max} memories. Delete some in the Memory tab, or upgrade for more.` }
    const category = MEMORY_CATEGORIES.includes(o.category as MemoryCategory) ? o.category : o.category === 'routine' ? 'habit' : 'fact'
    const pending = !!s.sensitive && !o.approved && this.opts.askBeforeSensitive()
    const memory = this.repos.memories.add(text, {
      category,
      source: o.source,
      conversationId: o.conversationId ?? null,
      importance: o.importance,
      expiresAt: resolveExpiry(o.expires),
      sensitive: !!s.sensitive,
      status: pending ? 'pending' : 'active'
    })
    void this.index()
    return pending ? { status: 'pending', memory, reason: s.sensitive! } : { status: 'saved', memory }
  }

  update(id: number, patch: { content?: string; category?: string; importance?: number; expires?: string | null }): Memory | null {
    const { expires, ...rest } = patch
    const m = this.repos.memories.update(id, { ...rest, ...(expires !== undefined ? { expiresAt: resolveExpiry(expires) } : {}) })
    if (m && patch.content !== undefined) void this.index()
    return m
  }

  private async findDuplicate(text: string): Promise<Memory | null> {
    await this.index()
    const lower = text.toLowerCase()
    const all = this.repos.memories.retrievable()
    const exact = all.find((m) => m.content.toLowerCase() === lower)
    if (exact) return exact
    const v = await this.embedOne(text)
    if (v) {
      for (const m of all) {
        const e = fromBlob(m.embedding)
        if (e && cosine(v, e) >= 0.93) return m
      }
      return null
    }
    // Keyword fallback: most significant words shared.
    const words = new Set(lower.match(/[a-z0-9]{4,}/g) ?? [])
    return (
      this.repos.memories.search(text, 5).find((m) => {
        const mw = new Set(m.content.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
        const overlap = [...words].filter((w) => mw.has(w)).length
        return overlap / Math.max(1, Math.min(words.size, mw.size)) >= 0.8
      }) ?? null
    )
  }

  /**
   * Hybrid retrieval: BM25 keyword hits and cosine similarity, blended with
   * importance, recency and how often a memory has proved useful.
   */
  async recall(query: string, o: { limit?: number; episodes?: number; excludeConversation?: number; touch?: boolean } = {}): Promise<Recall> {
    const limit = o.limit ?? 6
    const q = query.trim().slice(0, 2000)
    if (!q) return { memories: [], episodes: [] }
    this.repos.memories.pruneExpired()
    await this.index()
    const v = await this.embedOne(q)
    const now = Date.now()

    const kw = new Map(this.repos.memories.search(q, 20).map((m, i) => [m.id, 1 - i / 20]))
    const scored = this.repos.memories
      .retrievable()
      .map(({ embedding, ...m }) => {
        const e = v ? fromBlob(embedding) : null
        const sem = e ? cosine(v!, e) : 0
        const k = kw.get(m.id) ?? 0
        const relevant = (v ? sem >= 0.2 : false) || k > 0
        const ageDays = (now - Date.parse(m.lastUsedAt ?? m.updatedAt)) / 86400_000
        const score = (v ? 0.65 * sem + 0.25 * k : k) + 0.04 * (m.importance - 2) + 0.03 * Math.exp(-ageDays / 60) + 0.03 * (Math.min(m.useCount, 10) / 10)
        return { ...m, score, relevant }
      })
      .filter((m) => m.relevant)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ relevant: _r, ...m }) => m)

    let episodes: Recall['episodes'] = []
    const nEp = o.episodes ?? 2
    if (nEp > 0) {
      const ekw = new Map(this.repos.episodes.search(q, 10).map((e, i) => [e.id, 1 - i / 10]))
      episodes = this.repos.episodes
        .all()
        .filter((e) => e.conversationId !== o.excludeConversation)
        .map(({ embedding, ...e }) => {
          const ev = v ? fromBlob(embedding) : null
          const sem = ev ? cosine(v!, ev) : 0
          const k = ekw.get(e.id) ?? 0
          return { ...e, score: v ? 0.7 * sem + 0.3 * k : k, relevant: (v ? sem >= 0.25 : false) || k > 0.5 }
        })
        .filter((e) => e.relevant)
        .sort((a, b) => b.score - a.score)
        .slice(0, nEp)
        .map(({ relevant: _r, ...e }) => e)
    }
    if (o.touch !== false) this.repos.memories.touch(scored.map((m) => m.id))
    return { memories: scored, episodes }
  }

  /** Lines for the per-turn context block. */
  async contextFor(text: string, conversationId: number): Promise<string[]> {
    const r = await this.recall(text, { excludeConversation: conversationId })
    return [
      ...r.memories.map((m) => `${m.content}${m.expiresAt ? ' (temporary)' : ''}`),
      ...r.episodes.map((e) => `Earlier conversation (${e.startedAt.slice(0, 10)}) "${e.title}": ${e.summary.slice(0, 400)}`)
    ]
  }

  recordEpisode(conversationId: number, title: string, summary: string, startedAt: string): Episode {
    const e = this.repos.episodes.upsert(conversationId, title, summary, startedAt)
    void this.index()
    return e
  }
}
