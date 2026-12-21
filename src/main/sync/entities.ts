// How each synced entity maps onto local SQLite: wire field -> column, value conversions,
// and which local columns are device-only (never sent, never overwritten by a pull).
import type { SyncEntity } from '@shared/sync'

export interface LocalDef {
  entity: SyncEntity
  table: string
  /** wire field -> column */
  columns: Record<string, string>
  /** Wire booleans stored as 0/1. */
  bools?: string[]
  /** Pointer columns that are NOT NULL locally use this value for "none". */
  pointerNone?: Record<string, number | null>
  /** Pointer fields without which the row cannot exist locally. */
  required?: string[]
  /** Local columns cleared when these wire fields change on pull (embeddings are recomputed per device). */
  invalidate?: { fields: string[]; column: string }
}

export const LOCAL_DEFS: LocalDef[] = [
  { entity: 'project', table: 'projects', columns: { name: 'name', description: 'description', status: 'status', color: 'color', createdAt: 'created_at', updatedAt: 'updated_at', dueAt: 'due_at', milestones: 'milestones' } },
  {
    entity: 'conversation',
    table: 'conversations',
    columns: { title: 'title', summary: 'summary', summarizedThrough: 'summarized_through', extractedThrough: 'extracted_through', createdAt: 'created_at', updatedAt: 'updated_at', bookmarked: 'bookmarked' },
    bools: ['bookmarked'],
    pointerNone: { summarizedThrough: 0, extractedThrough: 0 }
  },
  { entity: 'message', table: 'messages', columns: { conversationId: 'conversation_id', role: 'role', text: 'text', content: 'content', meta: 'meta', createdAt: 'created_at' }, required: ['conversationId'] },
  {
    entity: 'memory',
    table: 'memories',
    columns: { content: 'content', category: 'category', source: 'source', conversationId: 'conversation_id', status: 'status', importance: 'importance', sensitive: 'sensitive', expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at', confidence: 'confidence', verified: 'verified', projectId: 'project_id', supersededBy: 'superseded_by', conflictWith: 'conflict_with' },
    bools: ['sensitive', 'verified'],
    invalidate: { fields: ['content', 'category'], column: 'embedding' }
  },
  {
    entity: 'episode',
    table: 'episodes',
    columns: { conversationId: 'conversation_id', title: 'title', summary: 'summary', startedAt: 'started_at', updatedAt: 'updated_at' },
    required: ['conversationId'],
    invalidate: { fields: ['title', 'summary'], column: 'embedding' }
  },
  { entity: 'task', table: 'tasks', columns: { title: 'title', notes: 'notes', priority: 'priority', dueAt: 'due_at', list: 'list_name', completedAt: 'completed_at', createdAt: 'created_at', projectId: 'project_id' } },
  { entity: 'note', table: 'notes', columns: { title: 'title', body: 'body', tags: 'tags', category: 'category', createdAt: 'created_at', updatedAt: 'updated_at', projectId: 'project_id' } },
  {
    entity: 'report',
    table: 'reports',
    columns: { title: 'title', kind: 'kind', query: 'query', body: 'body', citations: 'citations', status: 'status', error: 'error', conversationId: 'conversation_id', createdAt: 'created_at', updatedAt: 'updated_at' }
  },
  {
    entity: 'contact',
    table: 'contacts',
    columns: { name: 'name', nickname: 'nickname', photo: 'photo', birthday: 'birthday', phones: 'phones', emails: 'emails', location: 'location', address: 'address', category: 'category', company: 'company', title: 'title', socials: 'socials', notes: 'notes', tags: 'tags', dates: 'dates', favorite: 'favorite', remind: 'remind', summary: 'summary', summaryAt: 'summary_at', createdAt: 'created_at', updatedAt: 'updated_at' },
    bools: ['favorite', 'remind']
  },
  { entity: 'interaction', table: 'contact_interactions', columns: { contactId: 'contact_id', kind: 'kind', occurredAt: 'occurred_at', summary: 'summary', createdAt: 'created_at' }, required: ['contactId'] },
  { entity: 'notification', table: 'notifications', columns: { kind: 'kind', title: 'title', body: 'body', level: 'level', readAt: 'read_at', createdAt: 'created_at' } },
  { entity: 'activity', table: 'activity_log', columns: { tool: 'tool', args: 'args', status: 'status', approvedBy: 'approved_by', result: 'result', createdAt: 'created_at' } }
]

export const DEF_BY_ENTITY = new Map(LOCAL_DEFS.map((d) => [d.entity, d]))

/** Every table that has sync columns (used when switching accounts). */
export const SYNCED_TABLES = LOCAL_DEFS.map((d) => d.table)
