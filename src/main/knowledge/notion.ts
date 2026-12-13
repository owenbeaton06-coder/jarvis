// Knowledge Graph 2.0 — outbound Notion mirror (optional, off by default; turning it on is an export, so
// it needs the user). JARVIS writes one page per project, goal and decision under a page the user picks:
//   incremental — a content hash per node; unchanged nodes are not touched;
//   conflict-safe — JARVIS never rewrites a page: changes are appended as dated updates, so edits the user
//                   made in Notion are never overwritten;
//   loop-safe — pages JARVIS created are remembered and skipped when Notion is read back in;
//   private — only 'normal' knowledge is exported (never finance, mail or personal).
import { EDGE_LABEL, TRUST_LABEL } from '@shared/knowledge'
import type { KnowledgeStore } from './store'
import { hashOf } from './ingest'

export interface NotionWriter {
  createPage: (parent: { pageId: string }, title: string, content: string) => Promise<{ id: string; url: string }>
  append: (pageId: string, content: string) => Promise<void>
}
export interface NotionMirrorState {
  enabled: boolean
  parentPageId: string | null
  lastSync: string | null
  lastError: string | null
  pages: number
}

const KEY = 'notion:mirror'
const TYPES = ['project', 'goal', 'decision']

export function mirrorState(s: KnowledgeStore): NotionMirrorState {
  const st = JSON.parse(s.kv(KEY) ?? 'null') as Omit<NotionMirrorState, 'pages'> | null
  const pages = (s.db.prepare("SELECT count(*) AS n FROM kg_kv WHERE key LIKE 'notion:page:%'").get() as { n: number }).n
  return { enabled: false, parentPageId: null, lastSync: null, lastError: null, ...(st ?? {}), pages }
}
export function setMirror(s: KnowledgeStore, o: { enabled: boolean; parentPageId?: string | null }): NotionMirrorState {
  const cur = mirrorState(s)
  // A page link ("…/Title-<32 hex>?v=…") or a bare id (with or without dashes).
  const idOf = (v: string): string | null => [...v.split('?')[0].matchAll(/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/gi)].at(-1)?.[0].replace(/-/g, '') ?? null
  const parent = o.parentPageId === undefined ? cur.parentPageId : o.parentPageId ? idOf(o.parentPageId) : null
  if (o.enabled && !parent) throw new Error('Choose the Notion page JARVIS should write under (paste its link).')
  s.setKv(KEY, JSON.stringify({ enabled: o.enabled, parentPageId: parent, lastSync: cur.lastSync, lastError: cur.lastError }))
  return mirrorState(s)
}

/** The page body for a node: what it is, how sure JARVIS is, and its current relationships. */
export function pageContent(s: KnowledgeStore, nodeId: number): string | null {
  const n = s.node(nodeId)
  if (!n || n.access !== 'normal') return null
  const rels = s
    .edgesOf(n.id, 'documents') // the 'documents' branch sees only normal knowledge
    .filter((e) => !e.validTo)
    .slice(0, 25)
    .map((e) => {
      const other = s.node(e.src === n.id ? e.dst : e.src)
      if (!other || other.access !== 'normal') return null
      return e.src === n.id ? `- ${EDGE_LABEL[e.type] ?? e.type} ${other.name}` : `- ${other.name} ${EDGE_LABEL[e.type] ?? e.type} this`
    })
    .filter(Boolean)
  return [n.description || '(no description)', `Type: ${n.type} · ${TRUST_LABEL[n.trust]}${n.validTo ? ` · no longer current since ${n.validTo.slice(0, 10)}` : ''}`, rels.length ? `Connections:\n${rels.join('\n')}` : '', 'Written by JARVIS from its knowledge graph.'].filter(Boolean).join('\n\n')
}

/** One incremental pass. Returns counts; errors stop the pass and are recorded (the next pass resumes). */
export async function syncMirror(s: KnowledgeStore, client: NotionWriter | null, max = 25): Promise<{ created: number; updated: number; skipped: number; error: string | null }> {
  const st = mirrorState(s)
  const out = { created: 0, updated: 0, skipped: 0, error: null as string | null }
  if (!st.enabled || !st.parentPageId) return { ...out, error: 'The Notion mirror is off.' }
  if (!client) return { ...out, error: 'Notion is not connected.' }
  const nodes = s.db.prepare(`SELECT id, name FROM kg_nodes WHERE type IN (${TYPES.map(() => '?').join(',')}) AND access = 'normal' AND json_extract(meta, '$.mergedInto') IS NULL AND coalesce(json_extract(meta, '$.kind'), '') NOT IN ('proposal', 'milestone') ORDER BY importance DESC`).all(...TYPES) as { id: number; name: string }[]
  for (const n of nodes) {
    if (out.created + out.updated >= max) break
    const content = pageContent(s, n.id)
    if (!content) continue
    const h = hashOf(content)
    const rec = JSON.parse(s.kv(`notion:page:${n.id}`) ?? 'null') as { pageId: string; hash: string } | null
    if (rec?.hash === h) {
      out.skipped++
      continue
    }
    try {
      if (!rec) {
        const page = await client.createPage({ pageId: st.parentPageId }, n.name.slice(0, 200), content)
        s.setKv(`notion:own:${page.id}`, String(n.id))
        s.setKv(`notion:page:${n.id}`, JSON.stringify({ pageId: page.id, hash: h, url: page.url }))
        out.created++
      } else {
        await client.append(rec.pageId, `Update ${s.now().slice(0, 10)} (JARVIS):\n\n${content}`)
        s.setKv(`notion:page:${n.id}`, JSON.stringify({ ...rec, hash: h }))
        out.updated++
      }
    } catch (e) {
      out.error = (e as Error).message.slice(0, 300)
      break
    }
  }
  s.setKv(KEY, JSON.stringify({ enabled: st.enabled, parentPageId: st.parentPageId, lastSync: s.now(), lastError: out.error }))
  return out
}
