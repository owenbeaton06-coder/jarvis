// Drizzle schema. Column types are chosen to map cleanly onto PostgreSQL
// (integer ids, ISO-8601 text timestamps, JSON stored as text).
import { sqliteTable, integer, text, index, blob, real } from 'drizzle-orm/sqlite-core'

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull()
})

export const secrets = sqliteTable('secrets', {
  name: text('name').primaryKey(),
  ciphertext: text('ciphertext').notNull(), // base64 of safeStorage-encrypted bytes
  hint: text('hint'),
  updatedAt: text('updated_at').notNull()
})

export const conversations = sqliteTable('conversations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  summary: text('summary'), // rolling summary of turns older than the window
  summarizedThrough: integer('summarized_through').notNull().default(0), // last message id folded into summary
  extractedThrough: integer('extracted_through').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  bookmarked: integer('bookmarked', { mode: 'boolean' }).notNull().default(false),
  /** 'user' (the user's chats) or 'agent' (JARVIS's own work). */
  origin: text('origin').notNull().default('user')
})

export const messages = sqliteTable(
  'messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    conversationId: integer('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant'] }).notNull(),
    text: text('text').notNull(), // plain text for display/search
    content: text('content').notNull(), // provider-neutral JSON blocks (text, tool_use, tool_result)
    meta: text('meta'), // JSON: tool views, citations
    createdAt: text('created_at').notNull()
  },
  (t) => [index('messages_conv_idx').on(t.conversationId, t.id)]
)

export const memories = sqliteTable('memories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  content: text('content').notNull(),
  category: text('category').notNull().default('general'),
  source: text('source', { enum: ['user', 'extracted', 'manual'] }).notNull(),
  conversationId: integer('conversation_id'),
  status: text('status', { enum: ['active', 'pending', 'superseded'] }).notNull().default('active'),
  importance: integer('importance').notNull().default(2),
  sensitive: integer('sensitive', { mode: 'boolean' }).notNull().default(false),
  confidence: real('confidence').notNull().default(0.8),
  verified: integer('verified', { mode: 'boolean' }).notNull().default(false),
  projectId: integer('project_id'),
  supersededBy: integer('superseded_by'),
  conflictWith: integer('conflict_with'),
  expiresAt: text('expires_at'),
  lastUsedAt: text('last_used_at'),
  useCount: integer('use_count').notNull().default(0),
  embedding: blob('embedding', { mode: 'buffer' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const episodes = sqliteTable('episodes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  conversationId: integer('conversation_id').notNull().unique(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  embedding: blob('embedding', { mode: 'buffer' }),
  startedAt: text('started_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

export const tasks = sqliteTable('tasks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  notes: text('notes'),
  priority: text('priority', { enum: ['low', 'medium', 'high', 'critical'] }).notNull().default('medium'),
  dueAt: text('due_at'),
  list: text('list_name').notNull().default('Inbox'),
  completedAt: text('completed_at'),
  createdAt: text('created_at').notNull(),
  projectId: integer('project_id')
})

export const notes = sqliteTable('notes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  tags: text('tags').notNull().default('[]'),
  category: text('category').notNull().default('General'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  projectId: integer('project_id')
})

export const activity = sqliteTable('activity_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  tool: text('tool').notNull(),
  args: text('args').notNull(),
  status: text('status', { enum: ['ok', 'error', 'denied', 'pending'] }).notNull(),
  approvedBy: text('approved_by', { enum: ['auto', 'user'] }),
  result: text('result'),
  durationMs: integer('duration_ms'),
  createdAt: text('created_at').notNull()
})

export const reports = sqliteTable('reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  kind: text('kind', { enum: ['web', 'news', 'company', 'compare', 'document'] }).notNull(),
  query: text('query').notNull(),
  body: text('body').notNull().default(''),
  citations: text('citations').notNull().default('[]'),
  status: text('status', { enum: ['running', 'done', 'error'] }).notNull(),
  error: text('error'),
  conversationId: integer('conversation_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
})

// Sync bookkeeping columns (uid, dirty, changed_at) exist on synced tables but are managed by
// triggers and the sync engine with raw SQL, so they are deliberately not part of these schemas.
export const projects = sqliteTable('projects', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  status: text('status', { enum: ['active', 'paused', 'done', 'archived'] }).notNull().default('active'),
  color: text('color').notNull().default('cyan'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  dueAt: text('due_at'),
  milestones: text('milestones').notNull().default('[]')
})

export const notifications = sqliteTable('notifications', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  level: text('level', { enum: ['info', 'warn', 'error'] }).notNull().default('info'),
  readAt: text('read_at'),
  createdAt: text('created_at').notNull()
})

export const docFiles = sqliteTable('doc_files', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  path: text('path').notNull().unique(),
  folder: text('folder').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  size: integer('size').notNull(),
  mtime: text('mtime').notNull(),
  sha256: text('sha256').notNull(),
  chars: integer('chars').notNull().default(0),
  error: text('error'),
  indexedAt: text('indexed_at').notNull()
})

export const docChunks = sqliteTable('doc_chunks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fileId: integer('file_id').notNull(),
  ord: integer('ord').notNull(),
  text: text('text').notNull(),
  embedding: blob('embedding', { mode: 'buffer' })
})
