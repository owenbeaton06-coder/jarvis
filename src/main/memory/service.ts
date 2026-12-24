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
  | { status: 'saved'; memory: Memory; superseded?: Memory }
  | { status: 'pending'; memory: Memory; reason: string; conflictsWith?: Memory }
  | { status: 'duplicate'; memory: Memory }
  | { status: 'rejected'; reason: string }

/** How a new statement relates to a similar stored one. */
export type Relation = 'same' | 'update' | 'conflict' | 'unrelated'
/** Asks a (small, fast) model to compare two statements; null when no model is available. */
export type Judge = (stored: string, incoming: string) => Promise<Relation | null>

export interface SaveOptions {
  category?: string
  source: Memory['source']
  conversationId?: number | null
  importance?: number
  expires?: string | null
  /** The user explicitly approved storing this exact text (skips the sensitivity queue). */
  approved?: boolean
  /** Link to a project (otherwise linked automatically when the text names an active project). */
  projectId?: number | null
}

export interface Recall {
  memories: (Memory & { score: number; /** Why it was found: closeness of meaning (0–1) and whether words matched. */ why?: { meaning: number; words: boolean } })[]
  episodes: (Episode & { score: number })[]
}

export class MemoryService {
  private embedder: Promise<Embedder | null> | null = null
  private indexing: Promise<void> = Promise.resolve()
  embedError: string | null = null

  constructor(
    private repos: Repos,
    private modelDir: string,
    private opts: { askBeforeSensitive: () => boolean; log?: (m: string, e?: unknown) => void; /** Plan limit on stored memories (-1 or absent = unlimited). */ maxMemories?: () => number; /** Compares a new memory with a similar stored one (conflict detection). */ judge?: Judge }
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
    const stated = o.source !== 'extracted' // you said it (or typed it) rather than JARVIS inferring it
    const dupe = await this.findDuplicate(text)
    if (dupe) {
      // Hearing it again from you confirms it.
      if (stated && !dupe.verified) {
        this.repos.memories.update(dupe.id, { verified: true, confidence: 0.95 })
        this.repos.memories.revise(dupe.id, 'confirmed', null, dupe.content, 'you said it again', o.source)
      }
      return { status: 'duplicate', memory: this.repos.memories.get(dupe.id) ?? dupe }
    }
    const max = this.opts.maxMemories?.() ?? -1
    if (max >= 0 && this.repos.memories.count() >= max) return { status: 'rejected', reason: `Your plan keeps up to ${max} memories. Delete some in the Memory tab, or upgrade for more.` }
    const category = MEMORY_CATEGORIES.includes(o.category as MemoryCategory) ? o.category : o.category === 'routine' ? 'habit' : 'fact'
    const projectId = o.projectId ?? this.projectMentioned(text)
    // Does it contradict or update something already known?
    const rel = await this.relatedFact(text)
    const conflicting = rel && (rel.relation === 'update' || rel.relation === 'conflict') ? rel.memory : null
    if (rel?.relation === 'same') return { status: 'duplicate', memory: rel.memory }
    // Unconfirmed information that contradicts what is known waits for you instead of replacing it.
    const pendingConflict = !!conflicting && !stated
    const pendingSensitive = !!s.sensitive && !o.approved && this.opts.askBeforeSensitive()
    const memory = this.repos.memories.add(text, {
      category,
      source: o.source,
      conversationId: o.conversationId ?? null,
      importance: o.importance,
      expiresAt: resolveExpiry(o.expires),
      sensitive: !!s.sensitive,
      status: pendingSensitive || pendingConflict ? 'pending' : 'active',
      projectId,
      conflictWith: pendingConflict ? conflicting!.id : null
    })
    if (pendingConflict) this.repos.memories.revise(conflicting!.id, 'conflict', conflicting!.content, text, `contradicted by unconfirmed memory #${memory.id}`, o.source)
    void this.index()
    if (pendingConflict) return { status: 'pending', memory, reason: `it contradicts “${conflicting!.content}”`, conflictsWith: conflicting! }
    if (pendingSensitive) return { status: 'pending', memory, reason: s.sensitive! }
    // You stated newer information: it replaces the old memory (which is kept in the history).
    if (conflicting) {
      this.repos.memories.supersede(conflicting.id, memory.id, rel!.relation === 'update' ? 'updated by you' : 'you stated something different', o.source)
      return { status: 'saved', memory, superseded: conflicting }
    }
    return { status: 'saved', memory }
  }

  /** An active project named in the text (whole words, case-insensitive). */
  private projectMentioned(text: string): number | null {
    const lower = ` ${text.toLowerCase()} `
    const hit = this.repos.projects
      .list()
      .filter((p) => p.status !== 'archived' && p.name.trim().length >= 3)
      .find((p) => new RegExp(`[^a-z0-9]${p.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z0-9]`).test(lower))
    return hit?.id ?? null
  }

  /** The most similar stored memories (up to two), judged by a small model. Measured with this
   *  embedding model, contradictions in different words ("vegetarian" / "enjoys steak") score ≈ 0.58
   *  and unrelated facts below ≈ 0.4, hence the 0.55 threshold; the judge makes the actual call. */
  private async relatedFact(text: string): Promise<{ memory: Memory; relation: Relation } | null> {
    if (!this.opts.judge) return null
    const v = await this.embedOne(text)
    if (!v) return null
    const candidates = this.repos.memories
      .retrievable()
      .map(({ embedding, ...m }) => ({ m, sim: embedding ? cosine(v, fromBlob(embedding)!) : 0 }))
      .filter((x) => x.sim >= 0.55)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, 2)
    for (const c of candidates) {
      try {
        const relation = await this.opts.judge(c.m.content, text)
        if (relation && relation !== 'unrelated') return { memory: c.m, relation }
      } catch (e) {
        this.opts.log?.('memory conflict check failed', e)
        return null
      }
    }
    return null
  }

  /** You approved a pending memory. If it contradicted another one, "replace" retires the old one. */
  approve(id: number, mode: 'replace' | 'keep' = 'replace'): Memory | null {
    const m = this.repos.memories.get(id)
    if (!m) return null
    const other = m.conflictWith
    const out = this.repos.memories.approve(id)
    if (other && mode === 'replace') this.repos.memories.supersede(other, id, 'you approved the newer information', 'user')
    return out
  }

  /** A correction (by you, or by JARVIS on your instruction): recorded in the memory's history and
   *  treated as confirmed. */
  update(id: number, patch: { content?: string; category?: string; importance?: number; expires?: string | null; projectId?: number | null; reason?: string }, source = 'user'): Memory | null {
    const before = this.repos.memories.get(id)
    if (!before) return null
    const { expires, reason, ...rest } = patch
    const corrected = patch.content !== undefined && patch.content.trim() !== before.content
    const m = this.repos.memories.update(id, { ...rest, ...(expires !== undefined ? { expiresAt: resolveExpiry(expires) } : {}), ...(corrected ? { verified: true, confidence: 0.95 } : {}) })
    if (m && corrected) {
      this.repos.memories.revise(id, 'corrected', before.content, m.content, reason ?? '', source)
      void this.index()
    }
    if (m && patch.projectId !== undefined && patch.projectId !== before.projectId) this.repos.memories.revise(id, 'linked', null, null, patch.projectId ? `linked to project #${patch.projectId}` : 'unlinked from its project', source)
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
    // Rank from lightweight rows; build full memories only for the few that are returned.
    const metas = this.repos.memories.rankingMeta()
    if (v) this.refreshVectors(metas)
    const scored = metas
      .map((m) => {
        const e = v ? (this.vectors.get(m.id)?.v ?? null) : null
        const sem = e ? cosine(v!, e) : 0
        const k = kw.get(m.id) ?? 0
        const relevant = (v ? sem >= 0.2 : false) || k > 0
        const ageDays = (now - Date.parse(m.lastUsedAt ?? m.updatedAt)) / 86400_000
        const imp = Math.min(3, Math.max(1, m.importance))
        const score = (v ? 0.65 * sem + 0.25 * k : k) + 0.04 * (imp - 2) + 0.03 * Math.exp(-ageDays / 60) + 0.03 * (Math.min(m.useCount, 10) / 10)
        return { id: m.id, score, relevant, why: { meaning: sem, words: k > 0 } }
      })
      .filter((m) => m.relevant)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .flatMap(({ id, score, why }) => {
        const m = this.repos.memories.get(id)
        return m ? [{ ...m, score, why }] : []
      })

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

  /** Decoded memory vectors, keyed by id and valid while the memory's updatedAt is unchanged. */
  private vectors = new Map<number, { stamp: string; v: Float32Array }>()

  /** Load vectors only for memories that are new or changed since they were cached. */
  private refreshVectors(metas: { id: number; updatedAt: string }[]): void {
    const live = new Set<number>()
    const stale: number[] = []
    for (const m of metas) {
      live.add(m.id)
      if (this.vectors.get(m.id)?.stamp !== m.updatedAt) stale.push(m.id)
    }
    if (stale.length) {
      const stamps = new Map(metas.map((m) => [m.id, m.updatedAt]))
      for (const r of this.repos.memories.embeddingsFor(stale)) {
        const v = fromBlob(r.embedding)
        if (v) this.vectors.set(r.id, { stamp: stamps.get(r.id)!, v })
        else this.vectors.delete(r.id)
      }
    }
    if (this.vectors.size > live.size) for (const id of this.vectors.keys()) if (!live.has(id)) this.vectors.delete(id)
  }

  /** Lines for the per-turn context block. */
  async contextFor(text: string, conversationId: number): Promise<string[]> {
    // Automatic per-message recall is not "use": counting it would keep boosting whatever was recalled
    // before (self-reinforcing ranking). Explicit recall (the memory search tool) still counts.
    const r = await this.recall(text, { excludeConversation: conversationId, touch: false })
    return [
      // Provenance travels with the memory: JARVIS must not present an inference as a confirmed fact.
      ...r.memories.map((m) => `${m.content}${m.expiresAt ? ' (temporary)' : ''}${m.verified ? '' : ' (unconfirmed: inferred from an earlier conversation)'}${m.projectId ? ` [project: ${this.repos.projects.get(m.projectId)?.name ?? m.projectId}]` : ''}`),
      ...r.episodes.map((e) => `Earlier conversation (${e.startedAt.slice(0, 10)}) "${e.title}": ${e.summary.slice(0, 400)}`)
    ]
  }

  recordEpisode(conversationId: number, title: string, summary: string, startedAt: string): Episode {
    const e = this.repos.episodes.upsert(conversationId, title, summary, startedAt)
    void this.index()
    return e
  }
}
