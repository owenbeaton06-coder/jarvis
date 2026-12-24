# Notion Intelligence

Notion as a knowledge source for all of JARVIS, through the official API (`Notion-Version: 2025-09-03`).

## Parts

| Part | File | Job |
| --- | --- | --- |
| Client | `src/main/integrations/notion.ts` | The only code that talks to Notion: pacing, retries, pagination, nested blocks, properties, the write gate |
| Sync | `src/main/notion/sync.ts` | Keeps the index current |
| Service | `src/main/notion/service.ts` | Search, live page reading, databases, connections, answers, diagnostics |
| Rules | `src/shared/notion.ts` | What kind of thing a page is, what a question asks for, citation checks |
| Screen | `src/renderer/src/notion/` | Notion Intelligence in All features |
| Tools | `src/main/tools/plugins.ts` | `notion_ask`, `notion_search`, `notion_read`, `notion_query_database`, `notion_status` |
| Graph | `src/main/knowledge/ingest.ts` | `notion` and `notionlink` sources |

Connecting, testing and disconnecting stay in the plugin manager (`src/main/plugins/manager.ts`).

## Token

Stored encrypted through the macOS Keychain, in the main process only. `NOTION_TOKEN` in the environment is used when none is stored. An app opened from the Dock does not see shell variables, so storing it in JARVIS is the normal way. The window can send a new token once and never read it back.

## Read-only

Every write passes `canWrite` in the client, which is off unless “Allow changes in Notion” is on. A refused write sends nothing. The API does not reveal a token's capabilities, so give the connection only “Read content” as well.

## Sync

- **Quick** (every 10 minutes by default): newest edits first, stopping at the first page of results with nothing new. Usually two requests.
- **Full** (first time, every six hours, and Sync now): everything shared, every database's entries, then a check on each page that did not show up. Notion's search is not a complete inventory, so a page is removed only after Notion answers 404 or says it is in the trash.
- Edit times are whole minutes, so a page read during the minute it was edited is read once more.

**Webhooks are not used.** Notion delivers them only to a public HTTPS address. JARVIS runs on a Mac without one, and passing workspace events through a public server would add exposure for no gain over a two-request check.

## What is kept

An index, not a copy: titles, properties, up to 40,000 characters of text per page for search, and small meaning vectors. Turning off “Keep page text” removes the text. Pages that look sensitive keep no text and never go to an AI. Long-term memory gets a line only when you press Remember. Disconnecting deletes the index.

## Known limits

- Text inside images, PDFs and files, forms, buttons and some embeds is not in the API. Comments are not read.
- Notion returns at most 10,000 entries of one database.
- Page kinds (project, task, idea) come from database and page names and columns. A name that says nothing is “other”.

## Tests

`tests/unit/notion.test.ts` and `tests/e2e/notion.spec.ts` use `tests/fixtures/fakeNotion.ts`, a stand-in with a made-up workspace. `JARVIS_NOTION_URL` is honoured only in isolated profiles.
