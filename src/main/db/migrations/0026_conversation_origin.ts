import type { Migration } from './types'

export const m0026: Migration = {
    id: 26,
    name: 'conversation_origin',
    // Who a conversation belongs to: the user ('user') or JARVIS's own work ('agent': background jobs,
    // the web operator, the engineering developer, Intel reports, diagnostics). Agent conversations
    // never appear in the chat list and never become "the current conversation". Device-only (not synced).
    sql: `
ALTER TABLE conversations ADD COLUMN origin TEXT NOT NULL DEFAULT 'user';
UPDATE conversations SET origin = 'agent' WHERE title LIKE 'Background · %' OR title LIKE 'Intel: %' OR title LIKE 'Diagnostics:%' OR title LIKE 'Web task: %' OR title = 'Web Intelligence checks';
CREATE INDEX conversations_origin_idx ON conversations(origin, updated_at);
`
  }
