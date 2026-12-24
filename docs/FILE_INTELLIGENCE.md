# Universal File Intelligence

Everything runs on this computer. The app reads only folders the user chose, and changes files only through an approved plan.

## Parts

| Part | Where |
| --- | --- |
| Understanding searches, text statistics, sensitive-content rules, near-duplicate signatures, tables, comparisons (pure, no file access) | `src/shared/fileintel.ts` |
| macOS and Windows rules: refused folders, path comparison, cloud placeholders | `src/main/files/platform.ts` |
| Reading PDF, Word, Excel, PowerPoint, OpenDocument, EPUB, CSV, web pages, text, archives | `src/main/files/readers.ts` |
| Finding, comparing, reading, embedding, following changes | `src/main/files/indexer.ts` |
| Meaning vectors in memory | `src/main/files/vectors.ts` |
| Search, answers, duplicates, relationships, plans, log | `src/main/files/service.ts` |
| Text recognition and picture fingerprints (Apple Vision) | `native/jarvis-native` (`pdf-ocr`, `media-analyze`) |
| Screens | `src/renderer/src/files/` |
| Chat tool `file_intelligence` (looks only) | `src/main/tools/fileintel.ts` |

It extends what was already there: the Second Brain index (`doc_files`, `doc_chunks`), the on-device embedding model used by Memory, Document Centre's engine for every move, rename and removal, and the Knowledge Graph's ingest. `LibraryService` is now a small face on the same index. Migration 54 only adds columns and tables.

## Pipeline

1. **Find.** Walk the chosen folders. Hidden files, tooling folders, app packages and the user's exclusions are skipped. Symbolic links are not followed.
2. **Compare.** Size and modification time decide what needs reading. The same file (by disk identity, size and time) under a new path is a move and is not read again. A folder that cannot be opened keeps its entries; it is not treated as deleted.
3. **Read.** SHA-256, text, tables; scanned PDFs and pictures go through text recognition. A file that is only in the cloud is not read, because reading would download it.
4. **Understand.** Category, topics, people, organizations, sensitive-content kinds, a MinHash signature for near-duplicates, a 64-bit fingerprint for pictures.
5. **Embed** each passage with the local model, then **link** new and changed documents to the others.

File events are followed as they happen, with a scheduled full check behind them. Work is asynchronous and yields between files.

## Permissions

- **May read** (`allowedFolders`): set with the system folder picker. The home folder itself, system folders, app data and key folders are refused.
- **May organize** (`doc_folders`): a separate permission for each folder. Without it no plan can be made there.
- **Approval**: every plan is a preview. Only approved steps run, and each is checked again right before it runs. A duplicate is removed only while the kept copy exists and is still byte-for-byte identical. Removal means the Trash.
- **Read-only mode** blocks every move, rename, removal and undo, including Document Centre's.
- **Undo** reverses moves and renames. Files in the Trash are taken back out when macOS allows access to the Trash; otherwise the user is told how.
- **AI**: summaries, answers and comparisons work without one. Sending text to the connected AI from these screens needs a confirmation for each request, is logged, and is refused for files that look sensitive. Asking JARVIS in chat shares the matching passages with the chat's AI, never from files that look sensitive. Plans made here never use an AI. Document Centre's own organizer may ask it about unclear names with a 400-character excerpt; for files that look sensitive it sends only the name.

## Privacy of the index

Text of files that look sensitive is not stored by default; only the kind of content is noted, never the value. The index is in JARVIS's own database and is not encrypted separately. FileVault covers it.

## Limits

- Windows: the rules and paths are covered by tests, but the feature has not been run on a Windows computer. PDF, older Word files and text recognition need the macOS helper.
- `.xls` and `.ppt` cannot be read. Pages, Numbers and Keynote files give only their first page.
- Videos and audio are found by name, date, size and place, not by what is said.
- Dates such as 03/04/2026 are skipped because their order is unknown.
- At most 150,000 files and 250 passages for each file.
- People and organizations are found by writing patterns, so some are missed.
