# Archive Centre 2.0

Tabs in the Archive Centre: Overview, Ask, Timeline, Health, Recovery, Media (the earlier photo and video archive).

- **Index:** `arc_records` is a searchable copy of text from existing tables, updated only when something was written. Sensitive and unapproved memories are left out.
- **Search:** keywords (FTS5) plus on-device embeddings, computed up to 200 records per search and cached.
- **Ask:** one AI call over at most 8 matching records, cached. Without a provider only the records are shown.
- **Connections:** records related by wording and meaning. They are suggestions, not stated links.
- **Versions and recycle bin:** notes, memories and tasks only (media has its own bin). Kept 30 days by default; up to 20 edits per record.
- **Backups:** database only, last 5, integrity checked. Restoring a whole backup is manual, with JARVIS closed: replace `jarvis.db` (remove `-wal` and `-shm`) with the backup file.
- **Account switch:** wiping local data also clears the index, history, cache and log. Backup files stay on disk.

Not included: automatic filing or metadata rewriting (Health only recommends), version history for documents and projects.
