import type { Migration } from './types'

export const m0041: Migration = {
  id: 41,
  name: 'voice_engine',
  // JARVIS Voice Engine: custom pronunciations (names, companies, players, terms), stored and reused by
  // every voice everywhere. A term is said as a respelling or exactly as given IPA.
  sql: `
CREATE TABLE voice_pronunciations (
  term TEXT PRIMARY KEY,
  say TEXT,
  ipa TEXT,
  category TEXT NOT NULL DEFAULT 'other',
  created_at TEXT NOT NULL,
  CHECK (say IS NOT NULL OR ipa IS NOT NULL)
);
`
}
