import type { Migration } from './types'

export const m0028: Migration = {
  id: 28,
  name: 'quote_identity',
  // A provider price can belong to a different company that shares the ticker on that exchange (TSX:BYD
  // is Boyd Group, not BYD Co.). Such quotes are kept, marked with the reason, and never used for values.
  sql: `ALTER TABLE fin_quotes ADD COLUMN rejected TEXT;`
}
