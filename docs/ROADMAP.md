# JARVIS: Personal AI OS upgrade (audit and phased plan)

## 1. Architecture audit (2026-11-29)

**Shell and process model.** JARVIS is an Electron 45 app built with electron-vite.

- **Main process (TypeScript)** holds all logic and secrets.
- **Renderer (React, Tailwind, Framer Motion)** handles the interface.
- **The bridge** is a typed, allow-listed RPC layer plus pushed events, defined in `src/shared/api.ts` and `src/shared/types.ts`.

**Composition root.** `src/main/app.ts` wires the following together:

- **Data:** repositories (SQLite through Drizzle, migrations, FTS5) and the vault (Keychain-encrypted through `safeStorage`).
- **Providers and tools:** ProviderManager (Groq, Anthropic, OpenAI, custom) and the ToolRegistry, which has 50 tools, risk tiers, approvals and the activity log.
- **Conversation:** the Orchestrator (streaming tool loop) and IntelService (background research).
- **Voice:** VoiceServices (the JARVIS Voice Engine or macOS speech, Groq or local transcription), SpeechService and VoiceController (wake word, voice detection, barge-in).
- **Integrations:** GoogleAuth ×2 (Gmail and Calendar), GmailClient, GoogleCalendarClient, the calendar source, NativeBridge (Swift: EventKit, PDFKit, NSWorkspace) and the Notifier.

| Area | Already working | Gaps against this brief |
| --- | --- | --- |
| Memory | `memories` table with FTS5, keyword retrieval each turn, `memory_save`/`search`/`forget`, automatic extraction after conversations, Memory tab (search, edit, delete, categories), rolling conversation summaries | Keyword-only retrieval; no recall of past conversations or decisions; no review queue for sensitive items; no temporary vs permanent distinction; no usage or importance ranking; missing categories (decision, objective, workflow) |
| Gmail | OAuth (PKCE, loopback), read, search, thread, drafts, send with approval, Mail panel | No priority-email ranking; reconnect and missing-scope handling is basic |
| Calendar | Google Calendar plus macOS EventKit through a single source; list and create; agenda | Cannot edit events; no conflict detection; no upcoming-commitments view |
| Briefing | Structured briefing, a panel, and the `daily_briefing` tool | No schedule or morning notification; no category settings; no project updates; no follow-ups from panel items |
| Research | Intel reports (web, news, company, compare, document) with citations, saved | No PDF export; no source-reliability or disagreement analysis; no follow-ups on a report |
| Files | `file_read` (PDF, Word, text), Spotlight `file_search`, create, move, trash | No index; no semantic search; no duplicate detection; no cross-document Q&A |
| Screen | None | All of it |
| Automation | Apps, URLs, dev environment, files, scripts, shell (approved), media, volume | No multi-step workflow runner with visible progress and cancel |
| Agent | Multi-step tool loop inside one turn | No objective → plan → task-list execution with pause, resume and history |
| Voice | Wake word (two-stage), barge-in on the wake word, continuous follow-ups, the JARVIS voice, playback controls | No barge-in by simply speaking; no whisper mode; no proactive spoken notifications |
| Monitor | CPU, memory, disk, battery (`pmset`), network, apps, history sparklines | No battery health; no hardware info; no detection of runaway processes |
| Proactive | Notifier: due tasks, low battery, replies while hidden, failed actions | No notification centre; no calendar conflicts or important emails; no frequency or importance settings |
| UI | Modes (Standby, Voice, Intelligence, Command) and panels | No section navigation for the new areas (Agent, Research, Memory, Files, Monitor, Notifications) |

**Risks and conflicts to manage:**

- **Single-threaded main process.** Long work such as indexing, agents and embeddings must not block IPC. Use async batches and yield between them.
- **The GPU is shared by Whisper and any new local models.** Keep the embedding model on CPU, since it is small.
- **Every new store needs a migration.** Migrations stay append-only: migration 3 onwards.

## 2. Phases

Each phase ends with tests, a regression run of every suite, and a report.

**Phase 1: memory and Google reliability.**

- *Semantic memory:* an on-device embedding model, multi-qa MiniLM-L6 at about 23 MB, running on the onnxruntime already shipped. Hybrid retrieval combines FTS5 with cosine similarity.
- *Episodic memory:* a summary of each past conversation, so earlier decisions can be recalled.
- *Memory metadata:* importance, usage counts and expiry, with temporary memories ("remember this for today") kept separate from permanent ones.
- *Categories:* adds decision, objective and workflow.
- *Sensitive information:* detected automatically and sent to a review queue instead of being saved silently.
- *Gmail:* a priority-email ranking tool.
- *Calendar:* edit events (Google and macOS), detect conflicts on demand and when creating events, and an upcoming-commitments view.
- *OAuth hardening:* explicit reconnect, a granted-scope display, and a missing-scope reconnect prompt.

**Phase 2: daily briefing scheduler, Research mode and Second Brain.**

- *Briefing:* a scheduler with a morning notification and optional voice briefing, category settings, project updates drawn from memory, and follow-ups.
- *Research:* reliability and disagreement analysis, PDF export (Electron `printToPDF`), and follow-ups on reports.
- *Second Brain:* a file index over authorized folders using text extraction, chunking and embeddings in SQLite, with semantic search, document Q&A, duplicates by content hash, and "find everything about X" across files, notes, memories and episodes.

**Phase 3: screen awareness and automation.**

- *Screen awareness:* one-shot capture and opt-in screen sessions through `desktopCapturer`, gated by the macOS Screen Recording permission, with a visible indicator and nothing captured in the background. Vision analysis uses the active provider; Groq needs a vision-capable model.
- *Automation:* a workflow runner that shows each step, can be cancelled, and asks approval for sensitive steps. Includes Downloads organisation (proposed plan, approve, then move), and app navigation through `open` and AppleScript, gated by the Automation permission.

**Phase 4: Agent mode and voice upgrades.**

- *Agent:* planner → task graph → executor, with per-task status, pause, resume and cancel, execution history and approvals, and honest failure reporting.
- *Voice:* barge-in when you start speaking (voice detection while speaking, relying on echo cancellation and a confidence gate), whisper mode (volume and rate), and proactive spoken notifications.

**Phase 5: system monitor, proactive intelligence and UI.**

- *System monitor:* battery health (`ioreg`), hardware information (`system_profiler`), and runaway-process detection.
- *Notification centre:* stored notifications with importance and frequency settings.
- *Proactive checks:* calendar conflicts, important email, forgotten commitments and long-running tasks.
- *Navigation:* sections for Intelligence, Agent, Research, Memory, Files, Monitor, Notifications and Settings.

## 3. Phase 1 status (complete, 2026-11-29)

**Delivered:**

- Hybrid semantic memory (FTS5 + on-device embeddings), past-conversation summaries, importance and usage ranking, temporary memories, and the new categories.
- The sensitive-information review queue, with secrets refused outright, plus the `memory_update` tool and the rebuilt Memory tab (Review and Past conversations views).
- `gmail_priority` and the Priority filter.
- `calendar_update` (Google partial update and EventKit `update-event`), `calendar_conflicts`, overlap warnings when creating or moving events, and the Agenda's 7-day commitments view.
- Granted and missing Google scopes in Settings, a Reconnect button, and a persistent missing-scope message.

**Bug found and fixed during testing.** Groq retired `llama-3.1-8b-instant`, JARVIS's background utility model, so automatic memory extraction and conversation summaries had been failing silently.

- The default is now `openai/gpt-oss-20b`, and stored settings are migrated.
- Background calls fall back to the main model on "model not found".
- Diagnostics now test the utility model with a real request.

**Verification:**

| Check | Result |
| --- | --- |
| Unit tests | 144 passed |
| End-to-end tests | 15 passed |
| Live checks with the real Groq key | Passed |

The live checks covered saving and then recalling a decision in a new conversation, extraction producing a habit, an objective, a temporary item and a summary, and a health detail going to Review.

**Not verified live:** real Gmail and Google Calendar calls need the user's Desktop OAuth client. EventKit `update-event` needs Calendar permission for the app. Both are unit-tested against stand-ins or compiled only.

**Known limitation and prerequisite for Phase 2.** Every request carries every tool definition: about 50 tools, roughly 5,000 tokens.

- On Groq's free tier, several requests within a minute hit the tokens-per-minute limit. JARVIS then waits out the `Retry-After` delay, which is visible as slow replies.
- Phase 2 should add **tool routing**, sending only the tool groups relevant to the request, before more tools are added.

## 4. Phase 1 dependencies

- **New dependencies:** none. The tokenizer is a small built-in BERT WordPiece implementation, and the model runs on the existing `onnxruntime-node`.
- **New model files:** `multi-qa-MiniLM-L6-cos-v1` (quantized ONNX, about 23 MB, plus `vocab.txt`), downloaded by `npm run models`. It was chosen over `all-MiniLM-L6-v2` and `bge-small-en-v1.5` in a question-to-statement retrieval comparison: it ranked 7 of 8 queries correctly, and unrelated queries score at most 0.11.
- **Google credentials:** unchanged. The user's Desktop OAuth client is still required for a real Gmail or Calendar connection.
