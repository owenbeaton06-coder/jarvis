// Builds the 3D Memory Universe from the real memory store. Links come only from metadata (project
// assignment, the conversation a memory was learned in, replacement and conflict links), an exact
// mention of a project's name, or on-device embedding similarity above a stated threshold. Sensitive
// memories keep their place in the graph but their text never leaves this process.
import type { UniverseData, UniverseEdge, UniverseNode } from '@shared/memoryUniverse'
import { groupOf } from '@shared/memoryUniverse'
import type { Repos } from '../db'
import { redact } from '../db/repos/activity'
import { cosine, fromBlob } from '../ai/embeddings'
import { mentions } from '../insight/intelligence'

export const SIMILAR_THRESHOLD = 0.6
const SIMILAR_PER_NODE = 3

const firstLine = (s: string, n = 70) => {
  const t = s.split(/(?<=[.!?])\s|\n/)[0].trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}

let cache: { key: string; data: UniverseData } | null = null

/** The universe, rebuilt only when memories, conversations or projects change (pairwise similarity is O(n²)). */
export function memoryUniverse(r: Repos): UniverseData {
  const k = r.db.$raw
    .prepare(
      "SELECT (SELECT count(*) || ':' || count(embedding) || ':' || ifnull(max(updated_at), '') FROM memories) || '|' || (SELECT count(*) || ':' || ifnull(max(updated_at), '') FROM episodes) || '|' || (SELECT count(*) || ':' || ifnull(max(updated_at), '') FROM projects) || '|' || (SELECT count(*) || ':' || ifnull(max(updated_at), '') FROM videos WHERE status = 'ready') AS k"
    )
    .get() as { k: string }
  if (cache?.key === k.k) return cache.data
  const data = buildUniverse(r)
  cache = { key: k.k, data }
  return data
}

export function buildUniverse(r: Repos, opts: { limit?: number } = {}): UniverseData {
  const db = r.db.$raw
  const limit = opts.limit ?? 5000
  const mems = r.memories.list(limit).filter((m) => m.status !== 'superseded')
  const projects = r.projects.list(true)
  const episodes = new Map(r.episodes.list(1000).map((e) => [e.conversationId, e]))
  const convTitle = new Map(r.conversations.list(5000).map((c) => [c.id, c.title]))
  const nodes: UniverseNode[] = []
  const edges: UniverseEdge[] = []
  const ids = new Set<string>()
  const add = (n: UniverseNode) => (ids.add(n.id), nodes.push(n))
  const link = (e: UniverseEdge) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target && edges.push(e)
  let sensitiveHidden = 0

  for (const p of projects)
    add({ id: `project:${p.id}`, kind: 'project', group: 'projects', label: p.name, content: p.description || null, category: 'project', createdAt: p.createdAt, updatedAt: p.updatedAt, lastUsedAt: p.updatedAt, useCount: 0, importance: 3, confidence: null, verified: null, status: p.status, sensitive: false, source: 'Project', conversationId: null, projectId: p.id })

  // Conversations that memories were learned in, plus recently summarised ones.
  const convIds = new Set<number>([...mems.map((m) => m.conversationId).filter((x): x is number => !!x), ...[...episodes.keys()].slice(0, 150)])
  for (const id of convIds) {
    const ep = episodes.get(id)
    const title = ep?.title || convTitle.get(id)
    if (!title || title.startsWith('Background · ') || title.startsWith('Diagnostics:')) continue
    add({ id: `conversation:${id}`, kind: 'conversation', group: 'conversations', label: firstLine(title), content: ep?.summary ? redact(ep.summary) : null, category: 'conversation', createdAt: ep?.startedAt ?? '', updatedAt: null, lastUsedAt: null, useCount: 0, importance: 2, confidence: null, verified: null, status: 'summary', sensitive: false, source: 'Conversation summary', conversationId: id, projectId: null })
  }

  for (const m of mems) {
    if (m.sensitive) sensitiveHidden++
    add({
      id: `memory:${m.id}`,
      kind: 'memory',
      group: groupOf(m.category, m.expiresAt),
      label: m.sensitive ? 'Sensitive memory (text hidden)' : firstLine(redact(m.content)),
      content: m.sensitive ? null : redact(m.content),
      category: m.category,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
      lastUsedAt: m.lastUsedAt,
      useCount: m.useCount,
      importance: m.importance,
      confidence: m.confidence,
      verified: m.verified,
      status: m.status,
      sensitive: m.sensitive,
      source: m.source === 'user' ? 'You told JARVIS' : m.source === 'manual' ? 'Added by you' : 'Inferred by JARVIS from a conversation',
      conversationId: m.conversationId,
      projectId: m.projectId
    })
  }

  for (const m of mems) {
    const id = `memory:${m.id}`
    if (m.projectId) link({ source: id, target: `project:${m.projectId}`, kind: 'project', evidence: 'Assigned to this project' })
    else if (!m.sensitive) for (const p of projects) if (mentions(m.content, p.name)) link({ source: id, target: `project:${p.id}`, kind: 'mentions', evidence: `Mentions “${p.name}” by name` })
    if (m.conversationId) link({ source: id, target: `conversation:${m.conversationId}`, kind: 'learned-in', evidence: 'Learned in this conversation' })
    if (m.supersededBy) link({ source: id, target: `memory:${m.supersededBy}`, kind: 'replaced', evidence: 'Replaced by the newer memory' })
    if (m.conflictWith) link({ source: id, target: `memory:${m.conflictWith}`, kind: 'conflict', evidence: 'Flagged as contradicting it (waiting for your review)' })
  }

  // Videos JARVIS watched: one node each, linked to the memory JARVIS saved about it.
  const videos = db.prepare("SELECT id, title, channel, subject, summary, key_points, created_at, updated_at FROM videos WHERE status = 'ready' ORDER BY id DESC LIMIT 500").all() as { id: number; title: string; channel: string | null; subject: string | null; summary: string; key_points: string; created_at: string; updated_at: string }[]
  for (const v of videos) {
    let points: { t: number; text: string }[] = []
    try {
      points = JSON.parse(v.key_points)
    } catch {
      /* none */
    }
    const at = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
    add({ id: `video:${v.id}`, kind: 'video', group: 'videos', label: v.title, content: [v.summary, ...points.map((p) => `• [${at(p.t)}] ${p.text}`)].join('\n'), category: v.subject ?? 'video', createdAt: v.created_at, updatedAt: v.updated_at, lastUsedAt: null, useCount: 0, importance: 2, confidence: null, verified: null, status: 'watched', sensitive: false, source: `Video JARVIS watched${v.channel ? ` · ${v.channel}` : ''}`, conversationId: null, projectId: null, videoId: v.id })
    for (const m of mems) if (!m.sensitive && m.content.includes(`Watched the video “${v.title}”`)) link({ source: `memory:${m.id}`, target: `video:${v.id}`, kind: 'about', evidence: 'JARVIS saved this memory when it watched the video' })
  }

  // Meaning: on-device embeddings (the same ones memory recall uses); top matches above the threshold.
  const rows = db.prepare("SELECT id, embedding FROM memories WHERE status != 'superseded' AND embedding IS NOT NULL").all() as { id: number; embedding: Buffer }[]
  const vecs: { id: number; v: Float32Array }[] = []
  for (const x of rows) {
    const v = fromBlob(x.embedding)
    if (v && ids.has(`memory:${x.id}`)) vecs.push({ id: x.id, v })
  }
  const seen = new Set<string>()
  for (let i = 0; i < vecs.length; i++) {
    const best: { j: number; s: number }[] = []
    for (let j = 0; j < vecs.length; j++) {
      if (i === j) continue
      const s = cosine(vecs[i].v, vecs[j].v)
      if (s >= SIMILAR_THRESHOLD) best.push({ j, s })
    }
    best.sort((a, b) => b.s - a.s)
    for (const b of best.slice(0, SIMILAR_PER_NODE)) {
      const a = vecs[i].id
      const c = vecs[b.j].id
      const key = a < c ? `${a}-${c}` : `${c}-${a}`
      if (seen.has(key)) continue
      seen.add(key)
      link({ source: `memory:${a}`, target: `memory:${c}`, kind: 'similar', evidence: `Similar meaning (on-device embedding similarity ${b.s.toFixed(2)})`, score: Math.round(b.s * 100) / 100 })
    }
  }

  return { nodes, edges, stats: { memories: mems.length, conversations: nodes.filter((n) => n.kind === 'conversation').length, projects: projects.length, sensitiveHidden, semantic: vecs.length > 0, similarThreshold: SIMILAR_THRESHOLD } }
}
