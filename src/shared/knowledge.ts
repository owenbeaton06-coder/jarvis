// KNOWLEDGE GRAPH 2.0 — shared model. One graph for every branch: nodes and relationships derived from
// JARVIS's own records, each with provenance, trust, confidence, a validity period and an access tag.
// Pure rules (normalisation, permissions, scoring) live here so they are tested and identical everywhere.

export const NODE_TYPES = ['person', 'organization', 'project', 'memory', 'conversation', 'document', 'event', 'decision', 'goal', 'task', 'concept', 'technology', 'location', 'research', 'financial', 'software', 'video', 'note', 'custom'] as const
export type NodeType = (typeof NODE_TYPES)[number]

export const EDGE_TYPES = ['related_to', 'part_of', 'created_by', 'depends_on', 'influences', 'contradicts', 'supports', 'derived_from', 'connected_to', 'replaces', 'occurred_before', 'occurred_after', 'belongs_to', 'mentions', 'about', 'works_at', 'knows', 'involves', 'inspired_by', 'blocked_by', 'references', 'located_in'] as const
export type EdgeType = (typeof EDGE_TYPES)[number]

export const EDGE_LABEL: Record<string, string> = {
  related_to: 'related to',
  part_of: 'part of',
  created_by: 'created by',
  depends_on: 'depends on',
  influences: 'influences',
  contradicts: 'contradicts',
  supports: 'supports',
  derived_from: 'derived from',
  connected_to: 'connected to',
  replaces: 'replaces',
  occurred_before: 'occurred before',
  occurred_after: 'occurred after',
  belongs_to: 'belongs to',
  mentions: 'mentions',
  about: 'about',
  works_at: 'works at',
  knows: 'knows',
  involves: 'involves',
  inspired_by: 'inspired by',
  blocked_by: 'blocked by',
  references: 'references',
  located_in: 'located in'
}

/** Your own relationship types are allowed too (lower_snake_case), e.g. “mentors”, “invested_in”. */
export const CUSTOM_REL = /^[a-z][a-z0-9_]{1,39}$/
export const relLabel = (t: string): string => EDGE_LABEL[t] ?? t.replace(/_/g, ' ')
/** Your own entity types are allowed too (lower-case words), e.g. “recipe”, “car”. */
export const CUSTOM_TYPE = /^[a-z][a-z0-9 _-]{1,29}$/

/** user: the user said or confirmed it · verified: from an external source with a citation · inferred: AI · unverified: an assumption. */
export type Trust = 'user' | 'verified' | 'inferred' | 'unverified'
export const TRUST_LABEL: Record<Trust, string> = { user: 'Confirmed by you', verified: 'Externally verified', inferred: 'AI inference', unverified: 'Unverified assumption' }

/**
 * Access tags. A branch only retrieves knowledge whose tag it may see; an inferred relationship always
 * carries the most restrictive tag of what it was derived from. 'secret' is never retrieved by anyone.
 */
export type Access = 'normal' | 'finance' | 'mail' | 'personal' | 'secret'
export const ACCESS_RANK: Record<Access, number> = { normal: 0, personal: 1, finance: 2, mail: 2, secret: 9 }
export const BRANCH_ACCESS: Record<string, Access[]> = {
  brain: ['normal', 'personal', 'finance', 'mail'],
  memory: ['normal', 'personal', 'finance', 'mail'],
  finance: ['normal', 'finance'],
  integrations: ['normal', 'mail'],
  performance: ['normal', 'personal'],
  evolution: ['normal'],
  intelligence: ['normal'],
  science: ['normal'],
  engineering: ['normal'],
  strategy: ['normal'],
  documents: ['normal'],
  archive: ['normal', 'personal'],
  studio: ['normal'],
  learn: ['normal'],
  voice: ['normal', 'personal'],
  spatial: ['normal'],
  automation: ['normal', 'personal']
}
export function mayAccess(branch: string, access: Access): boolean {
  if (access === 'secret') return false
  return (BRANCH_ACCESS[branch] ?? ['normal']).includes(access)
}
/** The more restrictive of two tags (inferences inherit the strictest source). */
export function stricter(a: Access, b: Access): Access {
  return ACCESS_RANK[a] >= ACCESS_RANK[b] ? a : b
}

export interface KNode {
  id: number
  key: string
  type: string
  name: string
  description: string
  meta: Record<string, unknown>
  sourceType: string
  sourceId: string | null
  trust: Trust
  confidence: number
  importance: number
  access: Access
  validFrom: string | null
  validTo: string | null
  createdAt: string
  updatedAt: string
  degree?: number
}

export interface KEdge {
  id: number
  src: number
  dst: number
  type: string
  confidence: number
  strength: number
  explicit: boolean
  access: Access
  validFrom: string | null
  validTo: string | null
  createdAt: string
  updatedAt: string
  sources: { sourceType: string; sourceId: string | null; evidence: string; confidence: number; at: string }[]
}

export interface KHistory {
  id: number
  at: string
  entity: 'node' | 'edge'
  entityId: number
  action: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  actor: string
  reason: string
}

export interface Discovery {
  id: number
  at: string
  kind: 'relationship' | 'pattern' | 'contradiction' | 'gap' | 'reusable' | 'improvement' | 'duplicate' | 'stale'
  title: string
  why: string
  evidence: string[]
  nodeIds: number[]
  confidence: number
  status: 'new' | 'dismissed' | 'accepted'
}

export interface GraphSlice {
  nodes: KNode[]
  edges: KEdge[]
  total: { nodes: number; edges: number }
  /** True when more nodes exist than were returned (load more by expanding nodes). */
  truncated: boolean
  /**
   * Sources shown as one cluster node instead of individually (e.g. 149 science candidates). A cluster
   * node has a negative id and sourceType 'cluster'; its edges are the grouped nodes' links, combined.
   */
  clusters?: { sourceType: string; label: string; count: number; nodeId: number }[]
}

/** Sources that can be grouped into a single cluster in the Knowledge Universe, with their label. */
export const CLUSTERABLE: Record<string, string> = { science: 'Science candidates' }
export const isCluster = (n: Pick<KNode, 'sourceType'>): boolean => n.sourceType === 'cluster'

export interface ContextFact {
  node: Pick<KNode, 'id' | 'type' | 'name' | 'description' | 'trust' | 'confidence' | 'sourceType' | 'sourceId' | 'validTo' | 'access'>
  score: number
  /** How it was reached: direct semantic match, or via a relationship from a match. */
  via: string
}

export interface KStatus {
  nodes: number
  edges: number
  byType: Record<string, number>
  byTrust: Record<string, number>
  pendingSources: number
  lastIngest: string | null
  lastMaintenance: string | null
  semantic: boolean
  retrievalAt5: number | null
  discoveriesNew: number
}

/** Normalise an entity name for duplicate detection ("OpenAI, Inc." ≈ "openai"). */
export function normName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(inc|ltd|llc|corp|co|the|plc|gmbh)\b\.?/g, ' ')
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Retrieval score: semantic match first, then how strongly and reliably it is connected, how recent and
 * how important it is, and how trustworthy its source is.
 */
export function relevance(o: { similarity: number; edgeWeight: number; ageDays: number; importance: number; trust: Trust; expired: boolean }): number {
  const trust = { user: 1, verified: 0.9, inferred: 0.7, unverified: 0.5 }[o.trust]
  const recency = Math.exp(-o.ageDays / 365)
  return (o.similarity * 0.55 + o.edgeWeight * 0.2 + recency * 0.1 + o.importance * 0.15) * trust * (o.expired ? 0.4 : 1)
}

/** Cosine similarity of two normalised vectors. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

export interface KNodeDetail {
  node: KNode
  edges: (KEdge & { other: Pick<KNode, 'id' | 'name' | 'type' | 'trust' | 'validTo'> })[]
  history: KHistory[]
  /** Where the knowledge came from, and how to open it in JARVIS. */
  source: { label: string; open: { view: string; id?: number | string } | null; url?: string }
  mergedInto: number | null
}
export type KTimelineRow = KHistory & { name: string; type: string }
export interface KSliceQuery {
  limit?: number
  types?: string[]
  trust?: Trust[]
  since?: string
  until?: string
  includeExpired?: boolean
  minImportance?: number
  /** Source types to show as one cluster node each (keys of CLUSTERABLE). */
  group?: string[]
  /** Only nodes from these sources (memory, contact, note, user…). */
  sources?: string[]
  /** Only relationships of these types. */
  edgeTypes?: string[]
  /** Only nodes carrying this tag. */
  tag?: string
}
export interface KMaintenanceSummary {
  sources: number
  changed: number
  expired: number
  extracted: number | null
  embedded: number
  similar: number
  discoveries: number
  retrieval: { graph: number; baseline: number; queries: number } | null
  errors: string[]
  ms: number
}
export type KFullStatus = KStatus & { errors: string[]; pendingExtraction: number; retrievalBaseline: number | null; notion: { enabled: boolean; parentPageId: string | null; lastSync: string | null; lastError: string | null; pages: number; connected: boolean } }

/** Where a node's source record lives (for "open source" in the Source Inspector). */
export function sourceLink(sourceType: string, sourceId: string | null, meta: Record<string, unknown>): KNodeDetail['source'] {
  const id = sourceId ?? undefined
  const url = typeof meta.url === 'string' ? meta.url : undefined
  switch (sourceType) {
    case 'user': return { label: 'Added by you', open: null, url }
    case 'contact': case 'contact_interaction': return { label: 'Contacts', open: { view: 'contacts' }, url }
    case 'dev_task': return { label: 'Development Centre', open: { view: 'dev' }, url }
    case 'memory': return { label: 'Memory', open: { view: 'memory', id }, url }
    case 'conversation': return { label: 'Conversation', open: { view: 'conversation', id }, url }
    case 'project': return { label: 'Project', open: { view: 'project', id }, url }
    case 'goal': case 'milestone': case 'habit': return { label: 'Performance Intelligence', open: { view: 'performance' }, url }
    case 'task': return { label: 'Tasks', open: { view: 'tasks' }, url }
    case 'note': return { label: 'Notes', open: { view: 'note', id }, url }
    case 'report': return { label: 'Research report', open: { view: 'report', id }, url }
    case 'video': return { label: 'Video Library', open: { view: 'video', id: Number(id) }, url }
    case 'fin_account': case 'fin_holding': return { label: 'Finance', open: { view: 'finance' }, url }
    case 'science': return { label: 'Scientific Intelligence', open: { view: 'science' }, url }
    case 'eng_project': case 'eng_bug': return { label: 'Engineering', open: { view: 'engineering' }, url }
    case 'opportunity': return { label: 'Strategy', open: { view: 'strategy' }, url }
    case 'doc': return { label: 'Document Centre', open: { view: 'documents' }, url }
    case 'notion': return { label: 'Notion', open: null, url }
    case 'proposal': return { label: 'Evolution Centre', open: { view: 'evolution' }, url }
    case 'wf_mission': return { label: 'Agent Workforce mission', open: { view: 'workforce', id }, url }
    case 'hockey_player': return { label: 'Hockey Intelligence player', open: { view: 'hockey', id: `player:${id}` }, url }
    case 'hockey_scouting': case 'hockey_prediction': case 'hockey_me': return { label: 'Hockey Intelligence', open: { view: 'hockey', id: sourceType === 'hockey_me' ? 'development' : 'scouting' }, url }
    case 'sonic_composition': return { label: 'Sonic Intelligence composition', open: { view: 'sonic', id: `composition:${id}` }, url }
    case 'sonic_sound': return { label: 'Sonic Intelligence sound', open: { view: 'sonic', id: `sound:${id}` }, url }
    case 'entity': return { label: 'Found in your records (see its connections)', open: null, url }
    default: return { label: 'JARVIS', open: null, url }
  }
}

// ---------------------------------------------------------------- Knowledge Graph 2.1 additions
export interface KAnalytics {
  nodes: number
  edges: number
  byType: { type: string; n: number }[]
  byRelation: { type: string; n: number }[]
  byTrust: { trust: string; n: number }[]
  bySource: { source: string; n: number }[]
  topConnected: { id: number; name: string; type: string; degree: number }[]
  growth: { week: string; nodes: number; edges: number }[]
  recentNodes: { id: number; name: string; type: string; at: string; trust: string }[]
  recentEdges: { id: number; src: number; dst: number; srcName: string; dstName: string; type: string; explicit: boolean; at: string }[]
  inferredShare: number
}
export interface KAsOf {
  date: string
  existed: boolean
  node: Pick<KNode, 'id' | 'name' | 'type' | 'description' | 'trust' | 'confidence'> & { meta: Record<string, unknown>; validTo: string | null }
  relationships: { other: string; otherId: number; type: string; direction: 'out' | 'in'; explicit: boolean; since: string }[]
  changedSince: { at: string; action: string; what: string }[]
}
export interface KChange {
  at: string
  entity: 'node' | 'edge'
  entityId: number
  action: string
  actor: string
  summary: string
  nodeIds: number[]
}
export interface KIntegrity {
  checkedAt: string
  issues: { kind: string; count: number; detail: string; sample: string[] }[]
  fixed: number
}
