// 3D Memory Universe data: every node is a real record (a memory, a remembered conversation or a
// project) and every link is real metadata or a measured association, each with its evidence.

export const UNIVERSE_GROUPS = ['personal', 'preferences', 'projects', 'knowledge', 'events', 'conversations', 'videos'] as const
export type UniverseGroup = (typeof UNIVERSE_GROUPS)[number]

export const GROUP_INFO: Record<UniverseGroup, { label: string; describe: string }> = {
  personal: { label: 'Personal context', describe: 'People, habits and standing instructions' },
  preferences: { label: 'Preferences', describe: 'Likes, dislikes and how you want things done' },
  projects: { label: 'Projects', describe: 'Projects, decisions and objectives' },
  knowledge: { label: 'Knowledge', describe: 'Facts and workflows' },
  events: { label: 'Time-bound', describe: 'Memories with an expiry date (events, temporary context)' },
  conversations: { label: 'Conversations', describe: 'Summaries of past conversations' },
  videos: { label: 'Videos', describe: 'Videos JARVIS watched: their summaries and key points' }
}

/** Memory category → universe group (time-bound memories go to "events" whatever their category). */
export function groupOf(category: string, expiresAt: string | null): UniverseGroup {
  if (expiresAt) return 'events'
  if (category === 'person' || category === 'habit' || category === 'instruction') return 'personal'
  if (category === 'preference') return 'preferences'
  if (category === 'project' || category === 'decision' || category === 'objective') return 'projects'
  return 'knowledge'
}

export interface UniverseNode {
  /** memory:<id> · conversation:<id> · project:<id> */
  id: string
  kind: 'memory' | 'conversation' | 'project' | 'video'
  group: UniverseGroup
  label: string
  /** Full text (null for sensitive memories: never sent to the view). */
  content: string | null
  category: string
  createdAt: string
  /** When the record itself last changed (content, category, status). */
  updatedAt: string | null
  lastUsedAt: string | null
  useCount: number
  importance: number
  confidence: number | null
  verified: boolean | null
  status: string
  sensitive: boolean
  source: string
  conversationId: number | null
  projectId: number | null
  /** For video nodes: the Video Library id. */
  videoId?: number
}

export type UniverseEdgeKind = 'project' | 'mentions' | 'learned-in' | 'replaced' | 'conflict' | 'similar' | 'about'
export interface UniverseEdge {
  source: string
  target: string
  kind: UniverseEdgeKind
  /** Why the two are connected, in words (shown on hover/in the detail panel). */
  evidence: string
  /** Similarity score for 'similar' edges. */
  score?: number
}

export interface UniverseData {
  nodes: UniverseNode[]
  edges: UniverseEdge[]
  stats: { memories: number; conversations: number; projects: number; sensitiveHidden: number; semantic: boolean; similarThreshold: number }
}

export const EDGE_LABEL: Record<UniverseEdgeKind, string> = {
  project: 'assigned to project',
  mentions: 'mentions project',
  'learned-in': 'learned in conversation',
  replaced: 'replaced by newer memory',
  conflict: 'conflicts with',
  similar: 'similar meaning',
  about: 'about this video'
}
