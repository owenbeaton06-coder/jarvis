import { and, asc, desc, eq, gt } from 'drizzle-orm'
import type { ConversationSummary } from '@shared/types'
import { conversations, messages } from '../schema'
import { now, type Db } from '../client'

export type StoredMessage = typeof messages.$inferSelect
export type StoredConversation = typeof conversations.$inferSelect

/** Title prefix of conversations JARVIS runs background jobs in. */
export const BACKGROUND_PREFIX = 'Background · '

export class ConversationRepo {
  constructor(private db: Db) {}

  /** origin 'agent': JARVIS's own work, kept out of the chat list and never the current conversation. */
  create(title = 'New session', o: { origin?: 'user' | 'agent' } = {}): StoredConversation {
    const ts = now()
    const origin = o.origin ?? (title.startsWith(BACKGROUND_PREFIX) || title.startsWith('Diagnostics:') || title.startsWith('Intel: ') ? 'agent' : 'user')
    return this.db.insert(conversations).values({ title, createdAt: ts, updatedAt: ts, origin }).returning().get()
  }

  get(id: number): StoredConversation | null {
    return this.db.select().from(conversations).where(eq(conversations.id, id)).get() ?? null
  }

  /** The user's most recent conversation. JARVIS's own working conversations (background jobs,
   *  diagnostics) are never "current": voice and new messages must not land in them. */
  latest(): StoredConversation | null {
    return (
      this.db
        .select()
        .from(conversations)
        .where(eq(conversations.origin, 'user'))
        .orderBy(desc(conversations.updatedAt))
        .limit(1)
        .get() ?? null
    )
  }

  list(limit = 50): ConversationSummary[] {
    return this.db
      .select({ id: conversations.id, title: conversations.title, createdAt: conversations.createdAt, updatedAt: conversations.updatedAt, bookmarked: conversations.bookmarked })
      .from(conversations)
      .where(eq(conversations.origin, 'user'))
      .orderBy(desc(conversations.updatedAt))
      .limit(limit)
      .all()
  }

  /** Bookmarking is not an edit: it leaves updatedAt (and so the conversation's place in lists) alone. */
  setBookmark(id: number, on: boolean): void {
    this.db.update(conversations).set({ bookmarked: on }).where(eq(conversations.id, id)).run()
  }

  update(id: number, patch: Partial<Pick<StoredConversation, 'title' | 'summary' | 'summarizedThrough' | 'extractedThrough'>>): void {
    this.db.update(conversations).set({ ...patch, updatedAt: now() }).where(eq(conversations.id, id)).run()
  }

  delete(id: number): void {
    this.db.delete(conversations).where(eq(conversations.id, id)).run()
  }

  addMessage(conversationId: number, m: { role: 'user' | 'assistant'; text: string; content: unknown; meta?: unknown }): StoredMessage {
    const row = this.db
      .insert(messages)
      .values({
        conversationId,
        role: m.role,
        text: m.text,
        content: JSON.stringify(m.content),
        meta: m.meta === undefined ? null : JSON.stringify(m.meta),
        createdAt: now()
      })
      .returning()
      .get()
    this.db.update(conversations).set({ updatedAt: row.createdAt }).where(eq(conversations.id, conversationId)).run()
    return row
  }

  messages(conversationId: number, afterId = 0): StoredMessage[] {
    return this.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), gt(messages.id, afterId)))
      .orderBy(asc(messages.id))
      .all()
  }

  /** Remove rows after a given message (used by "regenerate"). */
  deleteAfter(conversationId: number, afterId: number): void {
    this.db.delete(messages).where(and(eq(messages.conversationId, conversationId), gt(messages.id, afterId))).run()
  }

  /** Delete conversations not updated within the retention window. Returns the number removed. */
  prune(olderThanDays: number): number {
    if (olderThanDays <= 0) return 0
    const cutoff = new Date(Date.now() - olderThanDays * 86400000).toISOString()
    return this.db.$raw.prepare('DELETE FROM conversations WHERE updated_at < ?').run(cutoff).changes
  }

  messageCount(): number {
    return (this.db.$raw.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n
  }
}
