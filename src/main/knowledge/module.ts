// KNOWLEDGE GRAPH 2.0 as a registered module: owns the store and engines, the background maintenance job
// ("knowledge" kind: every 30 minutes, retried by the job engine, idempotent), the RPC handlers the
// Knowledge Universe uses, and a briefing line for new discoveries. Failures are contained and logged.
import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { KFullStatus, KMaintenanceSummary, KNodeDetail } from '@shared/knowledge'
import { sourceLink } from '@shared/knowledge'
import type { MainEvent } from '@shared/types'
import type { JobEngine } from '../jobs/engine'
import type { AppModule } from '../modules/types'
import { KnowledgeService, type EmbedderLike, type MaintenanceReport } from './service'
import { mirrorState, setMirror, syncMirror, type NotionWriter } from './notion'
import { KnowledgeStore } from './store'
import { Curator, validRelation } from './curate'
import { ingestAll } from './ingest'

export interface KnowledgeHost {
  db: Database.Database
  jobs: JobEngine
  emit: (e: MainEvent) => void
  log: (m: string, e?: unknown) => void
  embedder: () => Promise<EmbedderLike | null>
  complete: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
  aiReady: () => boolean
  notion: () => NotionWriter | null
  /** AI extraction calls allowed per maintenance run (Settings → Memory; 0 = off). */
  extractBudget?: () => number
  /** New discoveries were found (other modules may react, e.g. a background workforce mission). */
  onDiscoveries?: (n: number) => void
  /** The user's own UI acts as the user: it may see every non-secret tag. */
  uiBranch?: string
}

const UI = 'memory'
const num = z.number().int().positive()

export function summary(r: MaintenanceReport): KMaintenanceSummary {
  return { sources: r.ingest.sources, changed: r.ingest.changed, expired: r.ingest.expired, extracted: r.extract?.items ?? null, embedded: r.embedded, similar: r.similar, discoveries: r.discoveries, retrieval: r.retrieval, errors: r.errors, ms: r.ms }
}

export function createKnowledgeModule(h: KnowledgeHost) {
  const store = new KnowledgeStore(h.db)
  const kg = new KnowledgeService({ store, embedder: h.embedder, complete: h.complete, aiReady: h.aiReady, log: h.log, extractBudget: h.extractBudget })
  const changed = () => h.emit({ type: 'data-changed', entity: 'knowledge' })
  const branch = h.uiBranch ?? UI

  const maintain = async (signal?: AbortSignal): Promise<KMaintenanceSummary> => {
    const r = await kg.maintain({ signal })
    if (mirrorState(store).enabled) {
      const n = await syncMirror(store, h.notion()).catch((e) => ({ error: (e as Error).message }))
      if (n.error) r.errors.push(`notion: ${n.error}`)
    }
    if (r.ingest.changed || r.embedded || r.discoveries || r.ingest.expired) changed()
    if (r.discoveries) h.onDiscoveries?.(r.discoveries)
    return summary(r)
  }

  const curator = new Curator(store)
  // Live sync: when memories, contacts, tasks, notes or projects change, their structure (deterministic,
  // no AI) is in the graph within ~15 s; AI entity extraction and discovery stay in the 30-minute job.
  let nudgeTimer: NodeJS.Timeout | null = null
  let lastSync: { at: string; changed: number; ms: number } | null = null
  const LIVE = ['memory', 'contact', 'contact_interaction', 'task', 'note', 'project', 'goal', 'milestone', 'conversation', 'dev_task']
  const syncNow = (only: string[] = LIVE) => {
    const t0 = Date.now()
    const r = ingestAll(store, only)
    lastSync = { at: store.now(), changed: r.changed + r.expired, ms: Date.now() - t0 }
    if (r.changed || r.expired) changed()
    if (r.errors.length) h.log(`knowledge live sync: ${r.errors.slice(0, 3).join(' · ')}`)
    return { ...r, ms: lastSync.ms }
  }
  const wanted = new Set<string>()
  const nudge = (also: string[] = []) => {
    also.forEach((t) => wanted.add(t))
    if (nudgeTimer) clearTimeout(nudgeTimer)
    nudgeTimer = setTimeout(() => {
      nudgeTimer = null
      try {
        const extra = [...wanted]
        wanted.clear()
        syncNow([...LIVE, ...extra])
      } catch (e) {
        h.log('knowledge live sync failed', e)
      }
    }, 15_000)
    nudgeTimer.unref?.()
  }
  const mutate = <T,>(f: () => T): T => {
    const r = f()
    changed()
    return r
  }

  const status = async (): Promise<KFullStatus> => ({ ...(await kg.status()), notion: { ...mirrorState(store), connected: !!h.notion() } })

  const detail = (id: number): KNodeDetail | null => {
    const node = store.node(num.parse(id))
    if (!node) return null
    const edges = store.edgesOf(node.id, branch).map((e) => {
      const o = store.node(e.src === node.id ? e.dst : e.src)!
      return { ...e, other: { id: o.id, name: o.name, type: o.type, trust: o.trust, validTo: o.validTo } }
    })
    return { node, edges, history: store.history('node', node.id), source: sourceLink(node.sourceType, node.sourceId, node.meta), mergedInto: (node.meta.mergedInto as number | undefined) ?? null }
  }

  const handlers = () => ({
    'kg.status': () => status(),
    'kg.slice': (q?: import('@shared/knowledge').KSliceQuery) => store.slice({ ...(q ?? {}), branch }),
    'kg.node': (id: number) => detail(id),
    'kg.expand': (id: number, depth?: number) => store.neighbors(num.parse(id), { branch, depth: depth ?? 1, limit: 150 }),
    'kg.search': (q: string) => store.search(z.string().max(300).parse(q), { branch, limit: 40 }),
    'kg.ask': (q: string) => kg.context(z.string().min(1).max(1000).parse(q), branch, { limit: 12 }),
    'kg.timeline': (o?: { limit?: number; before?: string; types?: string[] }) => store.timeline({ ...(o ?? {}), branch }),
    'kg.discoveries': (status?: 'new' | 'accepted' | 'dismissed' | 'all') => store.discoveries({ branch, status: status ?? 'new' }),
    'kg.resolve': (id: number, accept: boolean) => {
      const r = kg.resolveDiscovery(num.parse(id), !!accept)
      changed()
      return r
    },
    'kg.confirm': (id: number) => {
      const r = kg.confirmNode(num.parse(id))
      changed()
      return r
    },
    'kg.reject': (id: number) => {
      const r = kg.rejectNode(num.parse(id))
      changed()
      return r
    },
    'kg.rejectEdge': (id: number) => {
      const r = kg.rejectEdge(num.parse(id))
      changed()
      return r
    },
    'kg.unmerge': (id: number) => {
      const r = store.unmerge(num.parse(id), 'user')
      changed()
      return r
    },
    'kg.link': (src: number, dst: number, type: string, note?: string) => {
      const r = kg.link(num.parse(src), num.parse(dst), validRelation(z.string().max(40).parse(type)), z.string().max(300).optional().parse(note) ?? '')
      changed()
      return r
    },
    'kg.maintain': () => maintain(),
    // ---- Knowledge Graph 2.1: curation, time travel, analytics, integrity, live sync
    'kg.create': (o: { type: string; name: string; description?: string; tags?: string[] }) => mutate(() => curator.create(z.object({ type: z.string().max(30), name: z.string().min(2).max(200), description: z.string().max(8000).optional(), tags: z.array(z.string().max(40)).max(30).optional() }).parse(o))),
    'kg.update': (id: number, p: { name?: string; description?: string; tags?: string[]; type?: string }) => mutate(() => curator.update(num.parse(id), z.object({ name: z.string().min(2).max(200).optional(), description: z.string().max(8000).optional(), tags: z.array(z.string().max(40)).max(30).optional(), type: z.string().max(30).optional() }).parse(p))),
    'kg.retire': (id: number, reason?: string) => mutate(() => curator.retire(num.parse(id), z.string().max(300).optional().parse(reason) ?? '')),
    'kg.merge': (keepId: number, dropId: number) => mutate(() => curator.merge(num.parse(keepId), num.parse(dropId))),
    'kg.asOf': (id: number, date: string) => curator.asOf(num.parse(id), z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)).parse(date)),
    'kg.changes': (since: string, nodeId?: number) => curator.changes(z.string().max(40).parse(since), { nodeId: nodeId ? num.parse(nodeId) : undefined }),
    'kg.analytics': () => curator.analytics(store.allowedSql(branch)),
    'kg.integrity': (fix?: boolean) => mutate(() => curator.integrity(fix === true)),
    'kg.relations': () => (h.db.prepare('SELECT type, count(*) AS n FROM kg_edges WHERE valid_to IS NULL GROUP BY type ORDER BY n DESC').all() as { type: string; n: number }[]),
    'kg.sources': () => (h.db.prepare("SELECT source_type AS source, count(*) AS n FROM kg_nodes WHERE valid_to IS NULL GROUP BY source_type ORDER BY n DESC").all() as { source: string; n: number }[]),
    'kg.syncNow': () => ({ ...syncNow([...LIVE, 'doc', 'doclink', 'notion', 'notionlink', 'sec_account', 'sec_device', 'sec_exposure', 'sec_threat']), lastSync }),
    // Turning the mirror on is the user's decision (an export): only reachable from their own UI click or an always-confirm tool.
    'kg.setNotion': (o: { enabled: boolean; parentPageId?: string | null }) => ({ ...setMirror(store, z.object({ enabled: z.boolean(), parentPageId: z.string().max(400).nullable().optional() }).parse(o)), connected: !!h.notion() }),
    'kg.syncNotion': async () => {
      const r = await syncMirror(store, h.notion())
      changed()
      return r
    }
  })

  const setNotion = (o: { enabled: boolean; parentPageId?: string | null }) => ({ ...setMirror(store, o), connected: !!h.notion() })
  const syncNotion = () => syncMirror(store, h.notion()).finally(changed)
  const module: AppModule & { handlers: typeof handlers; kg: KnowledgeService; store: KnowledgeStore; curator: Curator; nudge: typeof nudge; maintain: typeof maintain; status: typeof status; detail: typeof detail; setNotion: typeof setNotion; syncNotion: typeof syncNotion } = {
    id: 'knowledge',
    handlers,
    curator,
    nudge,
    setNotion,
    syncNotion,
    kg,
    store,
    maintain,
    status,
    detail,
    runners: {
      knowledge: async (_job, ctx) => {
        const r = await maintain(ctx.signal)
        // Ingestion failing is a real failure (the engine retries); later stages degrade gracefully.
        if (r.errors.some((e) => !/^(extract|notion|evaluation|embeddings|discovery):/.test(e)) && !r.changed) throw new Error(r.errors.slice(0, 3).join(' · '))
        return { result: `${r.changed} source(s) updated, ${r.embedded} embedded, ${r.discoveries} new discover${r.discoveries === 1 ? 'y' : 'ies'}${r.retrieval ? `, retrieval@5 ${(r.retrieval.graph * 100).toFixed(0)}%` : ''}${r.errors.length ? ` · ${r.errors.length} issue(s)` : ''}`, verified: true }
      }
    },
    briefing: () => {
      try {
        const n = store.status().discoveriesNew
        return n ? [{ level: 'info' as const, text: `Knowledge Graph: ${n} new discover${n === 1 ? 'y' : 'ies'} in NEXUS → Knowledge.` }] : []
      } catch {
        return []
      }
    },
    afterStart: () => {
      try {
        h.jobs.ensure('knowledge:maintain', { kind: 'knowledge', title: 'Knowledge Graph: maintenance', objective: 'Ingest new records, extract entities, link, discover and evaluate', recur: 'every:30m', payload: {}, priority: 3 }, true)
      } catch (e) {
        h.log('knowledge start-up failed', e)
      }
    }
  }
  return module
}
export type KnowledgeModule = ReturnType<typeof createKnowledgeModule>
