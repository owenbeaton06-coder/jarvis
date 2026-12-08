import type { Migration } from './types'

export const m0025: Migration = {
    id: 25,
    name: 'memory_recall_indexes',
    // Recall runs on every message: expiring temporary memories and finding un-embedded rows must not
    // scan the whole table.
    sql: `
CREATE INDEX IF NOT EXISTS memories_status_idx ON memories(status);
CREATE INDEX IF NOT EXISTS memories_expires_idx ON memories(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS memories_unembedded_idx ON memories(id) WHERE embedding IS NULL;
`
  }
