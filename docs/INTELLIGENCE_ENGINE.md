# JARVIS Intelligence Engine (JIE) — audit, plan and progress

Living document for the "Master Intelligence Engine" upgrade. Updated at the end of every phase.
Status words mean what they say: **done** = implemented and tested, **partial** = some of it works
(the gap is listed), **missing** = not built.

## 1. Architecture audit (2026-12-05)

### What exists

| Area | Current implementation | Verdict |
| --- | --- | --- |
| Desktop app | Electron 45 + React 19 (electron-vite), main process holds all logic and secrets; typed allow-listed RPC + pushed events; three windows (main, companion orb, command center) sharing one `JarvisApp` | **Reuse** |
| AI providers | `ProviderManager`: GroqCloud (default, `openai/gpt-oss-120b`), Anthropic, OpenAI, any OpenAI-compatible; separate utility model for background work; per-provider token budget; `buildFor(model)` for task-specific models (used by Vision) | **Reuse**; extend with role → model mapping (reasoning / fast / vision) |
| Reasoning loop | `Orchestrator`: streamed tool loop, tool routing by group with `load_tools`, request validation (`llm/validate.ts`), budget trimming that never drops the current request | **Reuse** as the single reasoning core for chat, voice, companion and background work |
| Tool registry | `ToolRegistry`: ~95 tools, zod schemas, risk tiers (safe / confirm / always-confirm), escalation, approval broker (UI and voice), activity log with redaction; definitions validated at registration and before every request | **Reuse**; add output/timeout metadata and per-tool autonomy level |
| Memory | SQLite `memories` (FTS5 + on-device embeddings, categories incl. preference/project/decision/objective/workflow/instruction/fact, importance, usage, expiry, sensitive-review queue), `episodes` (summaries of past conversations), `projects` (+ milestones, deadlines), `tasks`, `notes`, `reports` (research), `doc_*` (Second Brain), knowledge graph and timeline views | **Reuse**; add source/confidence/verified, project links and conflict detection (Phase 2b) |
| Research | `IntelService`: multi-search reports with citations, saved to `reports` | **Reuse** as the Research agent's engine |
| Visual | Visual Intelligence Engine (lessons in `visual_lessons`) | Reuse |
| Mac control | Swift helper (EventKit, CoreAudio, CoreWLAN, IOBluetooth, Accessibility, frontmost watcher), Safari automation, camera, screen awareness | **Reuse** as the local execution layer |
| Gmail / Calendar | Google OAuth (PKCE), Gmail client, Google Calendar + macOS EventKit behind one `CalendarSource` | Reuse |
| Accounts & sync | Supabase JWT auth; offline-first three-way sync of the SQLite tables to a Postgres hub; server-side per-user **workspaces** that run the same core for the website chat | **Reuse** — the server is the natural cloud runtime |
| Owen Corp | `owen` schema: identities, product registry with scopes, cross-product consent, audit log | Reuse for future products (ULTRON) |
| Scheduling | Four independent timers: morning briefing (`setInterval` 60 s), notifier (due tasks, battery), Second Brain re-index (30 min), idle memory extraction | **Replace** with one durable job engine (no competing schedulers) |
| Notifications | `Notifier` (macOS notifications + stored notification list, synced) | Reuse; add categories and quiet hours |

### What is missing

1. **Durable work.** Nothing records "do X at time T", retries it, survives a restart or shows its state. Tasks (`tasks` table) are to-dos for the user, not executable jobs.
2. **A cloud runtime that runs on its own.** Server workspaces are created on demand for website requests and evicted after idle; no job ever runs there. **The server is not deployed**: it runs only on this Mac (`npm run local`), so "while my Mac is asleep" is impossible until it is hosted (Supabase + Fly.io, prepared in `server/README.md`, needs the user's accounts).
3. **Mac ↔ cloud execution bridge.** Sync moves data; nothing moves *work* (task delivery, acknowledgement, results, idempotency).
4. **Agents.** No delegation: one conversation loop does everything.
5. **Autonomy levels.** Per-tool ask/auto exists; no global level, pause switch, budgets or circuit breakers for unattended work.
6. **Notion.** Not present at all.
7. **Intelligence dashboard.** Parts exist (Timeline, Projects, Memory tab, Activity log); no task/agent/autonomy centre.

### Bugs and risks found

- The four timers each re-implement "has this run today?" logic (the briefing keeps its own marker in `settings`).
- Unattended work and approvals: an approval requested while nobody is watching waits 5 minutes then counts as denied — correct for safety, but background jobs need to *park* in "awaiting approval" instead.
- Groq free tier (8k tokens/min, 1k requests/day) limits how much background reasoning can run; budgets are required, not optional.

## 2. Phased plan

| Phase | Scope | Depends on |
| --- | --- | --- |
| 1 | This audit and plan | — |
| 2a | **Durable job engine** in the shared core (runs on the Mac now, on the server in Phase 4): job table + event history, lifecycle states, idempotency keys, leases, retries with backoff, timeouts, concurrency limit, daily run budget, per-kind circuit breaker, global pause, recurrence, cancellation; briefing and reminders moved onto it; AI tools to schedule/list/cancel; Task Center UI | — |
| 2b | Memory upgrade: source, confidence, verified flag, project links, duplicate/conflict detection with "ask before replacing", correction flow, memory timeline by project | 2a |
| 3 | Tool registry metadata (timeouts, output shape, autonomy level per tool), model roles (reasoning / fast / vision) | — |
| 4 | **Cloud runtime**: job runner inside the server with a persistent per-user worker (not idle-evicted while jobs are due), jobs synced through the hub, cloud-safe tool set | 2a, deployed server |
| 5 | **Mac execution bridge**: device registration, heartbeats, job delivery/ack/result over the existing authenticated sync channel, `waiting_for_mac`, re-check relevance and approval on reconnect, idempotent execution | 4 |
| 6 | **Notion**: connection (internal integration token for this single-user app; OAuth later for distribution), page/database selection, workspace mapping (10 databases, reusing equivalents), two-way sync with external ids, hashes, cursors, conflict copies, rate-limit and pagination handling, tools | 2a, user's Notion token |
| 7 | **Agent Manager**: research, project manager, knowledge, coding (Mac only, approvals), personal assistant, finance (read/report only) as job kinds with bounded context, tools and budgets; result validation; parent/child jobs | 2a, 3 |
| 8 | Intelligence dashboard (overview, agents, memory, Notion, autonomy, activity timeline) and notification categories + quiet hours | 2a–7 |
| 9 | Integration, reliability and security testing across all of the above | all |

## 3. Progress

### Phase 1 — audit and plan: **done** (2026-12-05)

### Phase 2a — durable job engine: **done** (2026-12-05)

| Component | State | Notes |
| --- | --- | --- |
| Job store (`jobs`, `job_events`, migration 7) | done | Lifecycle: created, planned, awaiting approval, scheduled, queued, running, waiting for Mac, waiting for external service, completed, failed, cancelled; full event history |
| Engine (`src/main/jobs/engine.ts`) | done | Leases (single runner), idempotency keys, retries 1/2/4 min, per-kind timeouts, concurrency limit, daily AI-job budget, circuit breaker (3 failures → 30 min), global pause, recurrence (`daily@`, `weekdays@`, `weekly:`, `monthly:`, `every:`), deadlines, stale-occurrence skipping, crash/sleep recovery, approval parking, rate-limit waits that do not consume attempts |
| One scheduler | done | The morning briefing's own timer was replaced by a recurring system job |
| Job kinds | done: reminder, briefing, agent | `agent` = background AI work through the same orchestrator |
| Autonomy levels 1–4 | done (background tool boundary) | L1 read · L2 + drafts · L3 + JARVIS's own records · L4 + follow-up jobs. Never in the background: anything needing confirmation, sending, deleting, or operating the computer/apps/browser/camera/screen |
| Provider sharing | done | AI jobs wait while you are talking to JARVIS; on Groq they use the utility model (separate rate limits) |
| AI tools | done | `schedule_job`, `list_jobs`, `cancel_job` |
| Intelligence dashboard (v1) | done | Workspaces → Intelligence: engine, autonomy, limits, Task Center (approve / run / retry / cancel, results, history), activity timeline |
| Notifications | done | Completed / failed / waiting-for-you background jobs notify (macOS + notification list) |

Tests: 26 engine/boundary tests (`tests/unit/jobs.test.ts`); full suite 338 passing. Live (real Groq, packaged app): a background job researched Notion competitors (4 web searches, 2 page reads) and completed with a sourced report; transient failures (provider tool error, empty answer, rate limits) were retried and recorded honestly.

Bug found and fixed during the live test: voice input could continue the most recently *updated* conversation, which a running background job had just become, so microphone transcripts landed in the job's conversation. Background and diagnostic conversations are now never treated as the current conversation.

### Phase 2b — memory provenance: **done** (2026-12-05)

| Component | State | Notes |
| --- | --- | --- |
| Provenance fields (migration 8) | done | confidence, verified, project link, replaced-by, conflicts-with; existing memories backfilled (stated → confirmed 0.95, inferred → unconfirmed 0.6); synced (links as uids) |
| Memory layers | done (mapped, not duplicated) | profile = preference/habit/person/instruction · semantic = fact · project = project/decision/objective · procedural = workflow · episodic = `episodes` · operational = `jobs` |
| Duplicates | done | Same text or same meaning → no new memory; hearing it again from you confirms an inferred one |
| Conflict detection | done | Similar memories (cosine ≥ 0.55, top 2) are compared by the utility model (same / update / conflict / unrelated). Stated by you → replaces the old memory (kept as history). Inferred by JARVIS → waits in Review ("Replace old" / "Keep both" / "Discard") |
| Corrections | done | Edits and `memory_update` record before/after/reason and mark the memory confirmed |
| Project association | done | Explicit (`memory_save` project) or automatic when the text names an active project |
| Provenance in answers | done | Recalled inferences are marked "unconfirmed" in JARVIS's context; `memory_search` shows confirmed/unconfirmed, date learned, project |
| Memory timeline | done | Memory tab → Timeline (by day, filter by project); per-memory history on click |

Tests: 10 new (`tests/unit/memory-provenance.test.ts`, real on-device embeddings, scripted judge); full suite 348 passing. Live: the conflict judge on the Groq utility model classified all four reference pairs correctly (update, conflict, unrelated, same). Migration verified on the real database (9 inferred → unconfirmed, 2 stated → confirmed).

Limitation: the website workspace saves memories without the conflict check (no judge wired on the server yet); the revision history is per device (not synced).

### Known limitations (now)

- Everything runs on this Mac: when it sleeps, jobs wait and run (or are skipped if stale) when it wakes. The cloud runtime (Phase 4) needs the server deployed.
- AI-written results are marked "not machine-verified"; sources are in the text.
- A background job that needs approval stops and reports what it needs ("NEEDS APPROVAL: …"); approving re-runs it with the same limited tools — sensitive actions still have to be done with you.
- Groq free tier: 8k tokens/min and ~1k requests/day per model limit how much background research can run.

### Required configuration (for later phases)

- Phase 4–5: Supabase project + server hosting (Fly.io config in `server/`), server Groq key.
- Phase 6: a Notion internal integration token (notion.so/my-integrations) and sharing the chosen pages/databases with it.

### Branches, the Brain and Transparent Mode — **done** (2026-12-05)

| Component | State | Notes |
| --- | --- | --- |
| Branch registry (`src/shared/branches.ts`) | done | 8 branches (Brain, Financial Intelligence, Voice, Intelligence, Memory, Spatial, Automation, Integrations): id, description, responsibilities, tool groups/tools, dependencies, settings. Pure and shared (reusable by future Owen Corp apps). Every registered tool maps to exactly one branch (tested) |
| Branch health (`src/main/brain/branches.ts`) | done | States ONLINE / IDLE / PROCESSING / DEGRADED / OFFLINE / NEEDS ATTENTION from the real services (AI provider status, voice/STT/TTS state, Tavily key, Google and Apple calendar access, job engine, finance ledger, camera permission and vision model). A branch is ONLINE only when its service has been verified; unverified = IDLE |
| The Brain record (`brain_runs`, migration 10) | done | Every turn (chat, voice, background, diagnostics) records the branches planned (tool routing), the branches actually used (tool calls), tool counts, duration and outcome; interrupted turns are closed as cancelled on restart; live "processing" state comes from turns in progress |
| Branch availability in planning | done | Planned branches that cannot work (Gmail not connected, no search key, camera denied) are flagged to the model for that request only (not stored) |
| Measured performance | done | Per branch over 7 days: requests, average time, success and error rates from the activity log (tool run time now recorded, migration 10) and the Brain record; "not measured"/zero when there is no data |
| UI | done | Home screen Branches panel (live states); Workspaces → Branches: overview, capabilities, activity, connections, settings (tool permissions, autonomy level), logs, performance |
| Transparent Mode | done | Top-bar toggle beside the modes (remembers the level) with Subtle / Balanced / High; central tokens (`--panel-opacity`, `--panel-blur`, `--border-opacity`, `--glow-intensity`, `--background-opacity`, `--surface-depth`); animated switch, none with reduced motion; stays opaque under macOS Reduce transparency |

Autonomy names map onto the existing levels: Recommend = 1, Approval required = 2, Authorized automation = 3 (4 adds follow-up jobs). Money movement, sending, deleting and operating apps are never automatic at any level.

Verified live (packaged app, real Groq): "What is my net worth right now, and what's the weather in Toronto today?" → planned brain, finance, intelligence, memory, integrations; used finance (finance_overview) and intelligence (weather_get); reply said no accounts are recorded instead of inventing a figure. UI check (`--ui-check`) read the live CSS for each Transparent level (background alpha 1 → 0.63 → 0.40 → 0.07; borders 0.16 → 0.30) and restored the user's setting.

Not in this step: the Brain still runs branches inside one model loop (parallel tool calls), not as separately scheduled sub-tasks with their own retries; voice timing (speech recognition latency) is not measured; Notion is shown as not configured.

### System Intelligence and home-screen navigation — **done** (2026-12-05)

| Component | State | Notes |
| --- | --- | --- |
| Monitor (`src/main/system/monitor.ts`) | done | One sampler in the main process for every window (replaces the renderer's 3 s polling); interval 1–60 s; pause/resume; 1 hour of history in memory (not saved); measures its own cost |
| Sources | done | systeminformation (CPU load per core, network, processes, file-system throughput), `vm_stat` (Activity Monitor's used = app + wired + compressed), `sysctl` (memory pressure, swap, P/E cores), `ioreg` IOAccelerator (GPU utilisation and memory), `pmset` (battery, thermal warnings), `system_profiler` (model, chip, GPU cores, battery health/cycles/condition), `sw_vers`. Serial numbers and hardware UUIDs are not read |
| Unsupported, shown as such | done | CPU frequency (macOS gives no live value on Apple silicon without admin tools; systeminformation's 2.4 GHz is a constant and is not shown), CPU/GPU temperatures and fan speeds (private SMC/HID only) |
| Alerts | done | CPU and memory sustained above thresholds, critical memory pressure, low free storage (battery threshold drives the existing low-battery notification); once per episode with hysteresis |
| UI | done | Home tile (pressure, GPU, free space, thermal; no duplication of the CPU/RAM/battery readouts already around the core and in the top bar) → full System Intelligence view: metric cards, history charts (CPU/memory/GPU, network, disk), top processes by CPU and memory, alert thresholds, availability table, monitoring cost. Read-only: no process termination or setting changes |
| Finance navigation | done | Home has a compact tile (no balances); Quick view = floating overlay (data loads only when opened); Full workspace = takes over the central area with Back (or Esc), chat and session untouched, last tab remembered. The top-bar Finance button opens the quick view |
| Automations tile | done | Scheduled / waiting / running jobs and the next run; opens the Task Center |

Verified live (packaged app, M4 MacBook Air): under a 6-process CPU load the monitor read 71–82 % vs `top` 72 % busy, returning to 16–17 % after; memory used 12.64 GB vs `vm_stat` 12.66 GB; free storage 297.2 GB = `df`; battery 41 % discharging = `pmset`, health 98 % / 144 cycles = System Information. Monitoring cost: ~15 ms of JARVIS CPU time per 3 s sample (≈0.5 % of one core). UI check: Home → quick overlay → full Finance view → Back → System view all confirmed in the live DOM; Transparent Mode applied over both views.

Bug found and fixed: free space was computed as total − used everywhere (Diagnostics, System controls, two AI tools). On APFS that overstated free space (340.9 GB vs 312.0 GB actually available); it now uses the file system's own figure.

### Transparent Mode fix, Thermal Intelligence, 3D Memory Universe — **done** (2026-12-05)

**Transparent Mode now really shows the desktop.** Causes: the background colour was painted four times (html, body, #root and the backdrop), so a 40 % tint composited to ~78 % opaque; the vignette stayed at full strength; and the window was not created transparent, so with native blur off it was simply opaque. Now the window is created transparent (Standard still paints it opaque), the tint is painted once, the vignette fades with the level, Subtle/Balanced use macOS's frosted material when native blur is on (with a lighter tint), and High is always unblurred. Measured mean alpha of the window's own pixels: Standard 1.00, Subtle 0.66, Balanced 0.52, High 0.26 (the rest is panels and text).

**Thermal Intelligence.** Public sources only: thermal pressure (`com.apple.system.thermalpressurelevel`, 0 nominal … 4 sleeping) every sample, with history chart and alert (moderate/heavy/off); throttling status (pmset CPU speed limit where reported, otherwise inferred from heavy pressure and labelled as such); battery temperature where the battery reports it (not on this M4 MacBook Air); °C/°F. CPU, GPU and SSD temperatures and fan speeds are listed as unsupported: on Apple silicon they are only readable through undocumented interfaces (IOHIDEventSystemClient / AppleSMC), which the standing rules exclude; this Mac has no fan.

**3D Memory Universe** (Branches → Memory, or the Memory card on the home screen). Plain Three.js (already a dependency): one InstancedMesh for all nodes, one Points cloud for halos, one LineSegments for links, particles only along real links; renders continuously only while animating, stops when hidden, no motion with reduced motion; list view fallback when WebGL is unavailable (and on demand). Nodes = active and pending memories (by cluster: personal, preferences, projects, knowledge, time-bound), remembered conversations and projects. Links = project assignment, exact project-name mention, conversation learned in, replaced-by, conflicts-with, and on-device embedding similarity ≥ 0.6 (top 3 per memory, score shown). Sensitive memories keep their node but their text never leaves the main process. Search uses the real hybrid memory recall, highlights matches and flies to them. Detail panel: category, source, created, last used, status/confidence, learned-in conversation, related links with evidence; Correct (recorded revision), Confirm/Approve (keep both / replace old), Delete. The graph is cached until memories, conversations or projects change. Verified live on the real store: 12 memories, 4 conversations, 19 links (11 learned-in, 8 similar); search "project" → 3 backend results, all highlighted, first opened.

Not done: CPU/GPU/SSD temperature and fan readings (needs your decision on undocumented interfaces); "important events" uses memories with an expiry date (there is no separate event type); application-reference nodes (e.g. Second Brain documents) are not in the universe yet.
