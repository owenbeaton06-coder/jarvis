# J.A.R.V.I.S. — Architecture Audit and Master Architecture

Status: **audit and roadmap (no code changed)**, 13 December 2026, against `main` at `0fef044`.
Figures below were measured from the repository, not estimated.

> **Update, 0.13.0.** Point 2 below is partly solved. The Event Hub (`src/main/ops/hub.ts`) turns new records from
> every module into typed, stored, replay-safe events that workflows subscribe to. See [OPERATIONS.md](OPERATIONS.md).
> Agents work in parallel on one scheduler, the job engine, with a governor for load and AI requests. See `docs/PARALLEL_EXECUTION.md`.
>
> The Intelligence Centre (`src/main/centre`) connects agents, goals, research, decisions and self-improvement over a
> bus with fixed rules. See [INTELLIGENCE_CENTRE.md](INTELLIGENCE_CENTRE.md).
> App Health → "How JARVIS is built" now shows module sizes, dependencies and circles for the installed version, so
> the figures here are the state of December 2026 and the app shows today's.

---

## 0. Summary

JARVIS is already one application with one brain, one durable job engine, one tool registry and one
local database. Its main weaknesses are not missing features but **how the parts are wired**:

1. **A 3,379-line composition root (`src/main/app.ts`)** wires most branches by direct closures. Only 5
   of ~25 domains use the `AppModule` contract (Intelligence, Self-Improvement, Knowledge Graph, Agent
   Workforce, Paper Trading). Everything else is constructed and its RPC handlers written inline.
2. **There is no internal event system.** The renderer gets events (`MainEvent`, 55 types), but services
   talk to each other through hand-written callbacks (`trigger`, `onTrigger`, `onDiscoveries`,
   `knowledge: …`). The knowledge graph therefore polls every 30 minutes instead of reacting to changes.
3. **Seven separate permission/approval mechanisms** coexist (§3.6). Each is sound on its own; together
   they mean "is this allowed?" has seven answers and approvals appear in four places.
4. **Duplicated capabilities**: research (six implementations), vector search (five private indexes),
   graph views (three), browser automation (two), document handling (three).
5. **No shared identifiers across a piece of work**: a chat turn, its brain run, the jobs it starts, a
   workforce mission, tool calls and audit entries each have their own id with no common trace.

None of this requires a rewrite. The roadmap (§11) moves to the target architecture in small,
reversible phases, each gated by the existing 677 unit and 43 end-to-end tests.

---

## 1. Current architecture map

### 1.1 Processes and runtimes

| Runtime | What runs there | Code |
|---|---|---|
| Electron **main process** (Mac) | Every service, the job engine, the database, tools, LLM calls | `src/main` (~52k lines in 39 areas) |
| Electron **renderer** | React UI, Zustand store; talks to main only through the typed RPC bridge | `src/renderer` |
| **Preload bridge** | `window.jarvis.call(method, …args)` + `on(event)`; 750 RPC methods in 45 namespaces | `src/preload`, `src/shared/api.ts` |
| **Swift helper** `jarvis-native` | EventKit (Calendar, Reminders), Vision/OCR, media reading, rendering | `native/` |
| **Worker threads** | Repository analysis (Software Engineering) | `src/main/engineering/analyzer.worker.ts` |
| **Cloud hub** | Accounts, billing (Stripe), sync bus, the website workspace (runs the same core handlers and orchestrator), releases; PostgreSQL (Supabase) | `server/src` |

### 1.2 Current component map (as built)

```
Renderer (React) ── typed RPC (750 methods) ──► JarvisApp (src/main/app.ts, composition root)
   Modes: Standby · Voice · Nexus · Command          │
   (an unreachable "intelligence" layout remains)    ├─ Core: Orchestrator (chat loop) · Brain runs · Branch registry
                                                     │        Personality · Prompts · Tool router (keyword + semantic)
                                                     ├─ Tool registry (233 tools, risk tiers, ApprovalBroker)
                                                     ├─ Job engine (12 kinds, lanes, leases, budgets, breaker, recovery)
                                                     ├─ Memory (hybrid FTS + embeddings) · Knowledge Graph 2.0 (module)
                                                     ├─ Agent Workforce (module) · Autonomy service (in Intelligence module)
                                                     ├─ Self-Improvement / Evolution + Human Development (module)
                                                     ├─ Branch services wired inline: Finance ledger · TickR market ·
                                                     │   Performance · Science · Chess · Visual · Archive · Documents ·
                                                     │   Library (Second Brain) · Studio · Tools-Studio (3D design) ·
                                                     │   Looks · Web Intelligence · Safari browser · Video watching ·
                                                     │   Vision (camera) · Voice · System/Mac control · Plugins
                                                     │   (Notion, Canva) · Google (Gmail, Calendar) · Account · Sync
                                                     ├─ Paper Trading Lab (module)
                                                     └─ SQLite (one file, 196 tables, 34 migrations) · Keychain vault
```

### 1.3 Branches as registered today (`src/shared/branches.ts`)

`brain, finance, voice, intelligence (= Web), memory, spatial, automation, integrations, learn,
science, engineering, strategy, archive, studio (= Tools/Creative), documents, performance,
evolution, workforce` — 18 branches, each with tool groups, dependencies and a live health check.

### 1.4 How parts communicate today

| From → To | Mechanism | Notes |
|---|---|---|
| Renderer → main | Typed RPC | Validated with zod in most handlers |
| Main → renderer | `MainEvent` stream (55 types); `data-changed {entity}` invalidation | One-way; renderer refetches |
| Service → service | Direct calls / closures injected in `app.ts` | Tight coupling through the composition root |
| Branch → Brain | Tools (registry) and `briefing()` lines | Good boundary |
| Triggers | `autonomy.trigger` (4 trigger types), `workforce.onEvent`, `knowledge.onDiscoveries` | Ad hoc; not persisted; not replayable |
| Background work | Job engine (durable) | One scheduler for everything — a strength |
| Local ↔ cloud | Sync engine: 10 entities (projects, conversations, messages, memories, episodes, tasks, notes, reports, notifications, activity) | KG, Workforce, Finance, TickR, Paper Lab, Science… are Mac-only |

### 1.5 Storage

- **SQLite** (`jarvis.db`, WAL), 196 tables with per-module prefixes (`fin_`, `kg_`, `wf_`, `paper_`,
  `sii_`, `eng_`, `strat_`, `sci_`…). Automatic backup before every migration (`*.pre-migration-NNNN-*.bak`).
- **Keychain-backed vault** for API keys (never sent to the renderer).
- **Files**: archive media, studio assets, models (`resources/models`: MiniLM embeddings, Whisper,
  wake word), logs.
- **Vector search**: one embedding model (MiniLM, 384-d) used by five private indexes — memory,
  knowledge graph, library, science literature, semantic tool router.
- **Cloud**: PostgreSQL (accounts, billing, synced entities).

---

## 2. Proposed architecture map (seven layers)

```
L6 INTERFACES      Standby · Voice · Nexus (knowledge interface around the orb) · Command
                    ───────────────────────────── typed RPC + UI events ─────────────────────────────
L1 CORE            JARVIS Brain: request understanding · planning · branch/capability selection ·
                   context assembly · decisions · personality/identity · result synthesis
                    ─────────────────────── Capability Registry (new contract) ───────────────────────
L3 ORCHESTRATION   Job Engine (durable, existing) · Agent Workforce (missions) · Workflow rules ·
                   Task Manager · Scheduling · Delegation
L4 SHARED          Policy & Autonomy Engine (one) · Research Engine (one) · Self-Improvement ·
   INTELLIGENCE    Perception (vision, screen, voice-in) · Spatial
L5 SPECIALIST      Financial · Software Engineering · Scientific · Performance · Creative ·
   BRANCHES        Archive · Learning · Web  (each an AppModule with capabilities, events, health)
L2 CENTRAL         Knowledge Graph 2.0 · Memory Engine · Vector index (shared) · Event bus + outbox ·
   INFRASTRUCTURE  Trace ids + structured log · SQLite (local) / PostgreSQL (cloud) · Vault
L7 INTEGRATIONS    macOS bridge (jarvis-native, system control, Finder) · Safari automation ·
   & EXECUTION     JARVIS browser runtime · Gmail · Calendar (Google/Apple) · Notion · Canva ·
                   market/science/web APIs · action runtime (tool execution under policy)
```

Rules of the target architecture:

1. A specialist branch depends only on **L2 contracts** (graph, memory, events, vectors, policy,
   research) and **its own** integrations — never on another branch's internals.
2. Cross-branch work goes **through the Brain or the Workforce**, using published capabilities.
3. Every consequential action passes **one** policy check and leaves **one** audit entry with a trace id.
4. Every state change that others may care about is **published as an event** (persisted, replayable).

---

## 3. Feature placement directory

Legend: ✅ exists and works · ◐ partial · ✗ not built · ⇄ duplicated/overlapping.

### 3.1 Financial Intelligence (L5)

| Feature | Status | Where today |
|---|---|---|
| MoneyPilot | ◐ (no feature by this name) | The personal-finance part of Finance: ledger, accounts, transactions, budgets, goals, forecasts, subscriptions, reports — **decision D1** |
| TickR | ✅ | `finance/market`, `finance/TickR.tsx` (TickR 2.0 shell) |
| Investments | ✅ | `finance` holdings + TickR Investments Integration |
| Paper Trading Lab | ✅ | `finance/paper` (separate ledger) |
| Market Research | ✅ | TickR assessments, company views; Workforce Financial department |
| Financial Planning | ◐ | Forecasts, affordability, savings goals; no multi-year plan |
| Risk Intelligence | ◐ | Portfolio concentration/volatility (TickR), lab risk limits; no unified risk view |

### 3.2 Software Engineering Intelligence (L5)

| Feature | Status | Where |
|---|---|---|
| Code Intelligence, Architecture Intelligence | ✅ | `engineering/analyzer` (repo graph, impact) |
| Development, Debugging, Testing agents | ✅ | `engineering/service` (isolated worktrees, sandboxed checks) |
| Repository Management | ✅ | connect, watch, branches, merges (approval) |
| Deployment | ◐ | merge only; no deploy pipeline |
| Overlap | ⇄ | Engineering's internal agent roles vs the Workforce Engineering department (the Workforce already delegates through `eng_task`; keep Engineering as the executor) |

### 3.3 Scientific Intelligence (L5)

| Feature | Status | Where |
|---|---|---|
| Planet Discovery, Astronomy | ✅ | `science` (TESS light curves, candidates) |
| NASA Intelligence | ✅ | Exoplanet Archive, MAST/TESS, NTRS, ADS (optional) |
| Scientific Research, Research Archive | ◐ | literature library (arXiv/NTRS, semantic search); no general research archive |
| Hypothesis Workspace | ✗ | — |

### 3.4 Performance Intelligence (L5)

Goals ✅, Habits ✅, Productivity/time ✅, Progress tracking and forecasts ✅, Reports ✅,
Calendar Intelligence ◐ (conflicts, workload and free time inside Performance; calendar access itself
is an L7 integration).

### 3.5 Creative Intelligence (L5)

| Feature | Status | Where |
|---|---|---|
| Video Creation Centre | ✅ | `studio` |
| Image Studio | ◐ | image generation exists inside Studio providers; no dedicated studio |
| Design Studio | ✅ | `tools-studio` (3D rooms/buildings) |
| Content Intelligence | ✗ | — |
| Media Editing | ◐ | Studio render/edit timeline |
| Looks (personal presentation) | ✅ but unplaced | `looks` — **decision D3** |

### 3.6 Archive Intelligence (L5)

Photos/Videos ✅ (`archive`), Documents ✅ but ⇄ three systems — Document Centre (organises folders),
Second Brain library (indexes documents for search), Archive (media); Timeline ✅ (Workspaces timeline);
Semantic search ✅ (archive, library). **Decision D6**.

### 3.7 Learning Intelligence (L5)

Chess Academy ✅, Stockfish ✅ (user's own copy), visual lessons ✅ (Learning Mode), Learning Library ✅
(saved lessons), Practice Engine ◐ (chess puzzles and daily training only), Adaptive Learning ◐ (chess
skill profile, Human Development skills).

### 3.8 Web Intelligence (L5)

Web Research ✅, Browser Agent ✅ ⇄ two runtimes (JARVIS's own browser `web/` and Safari automation
`browser/` — **decision D7**), Source Verification ◐ (Workforce citation checks only), Monitoring ✅,
Data Extraction ✅.

### 3.9 Not in the brief's list — proposed homes

| Today | Proposed layer |
|---|---|
| Strategic Intelligence (opportunity discovery) | L4 Research Engine consumer, or a Business branch — **decision D3** |
| Vision (camera), screen awareness | L4 Perception |
| Spatial branch | L4 Spatial (with Perception) |
| Voice | L6 interface + L4 Perception (speech in) |
| System/Mac control, Desktop, Accessibility | L7 macOS bridge |
| Plugins (Notion, Canva), Google | L7 integrations |
| Personality | L1 Core (identity and personalization) |
| Account, Sync, Billing | L2 infrastructure (identity and data) |

---

### 3.0 The ten systems (primary architecture) — as built

BRAIN, MEMORY, VOICE, INTELLIGENCE, SPATIAL, AUTOMATION, SELF IMPROVEMENT, SCIENTIFIC, TOOLS, AGENT
(`src/shared/systems.ts`). Every branch below is a module of exactly one system; BRAIN coordinates through
`src/main/brain/coordinator.ts`. Mapping, interfaces and UI: `docs/SYSTEMS.md`.

### 3.10 Hockey Intelligence (L5) — as built

One `AppModule` (`src/main/hockey/module.ts`) composing:

| Part | File | Owns tables |
|---|---|---|
| NHL database, research cycle, views, trade/analytics | `service.ts` | `hk_players`, `hk_player_seasons`, `hk_teams`, `hk_standings`, `hk_advanced`, `hk_draft_*`, `hk_notes`, `hk_contracts`, `hk_findings`, `hk_me*` |
| League registry (rows, not code), league feeds, identity links, directory, Profile 2.0 | `global.ts` | `hk_leagues`, `hk_league_teams`, `hk_league_standings`, `hk_games`, `hk_league_players`, `hk_league_player_seasons`, `hk_awards` |
| Watchlists, monitoring alerts with evidence, trending snapshots | `watch.ts` | `hk_watchlists`, `hk_watch_items`, `hk_watch_snapshots` |
| AI scouting department (5 scouts + lead, citation-checked) | `scouting.ts` | `hk_scout_runs`, `hk_scout_reports` (append-only) |
| Prediction tracker (resolution, Brier, calibration) | `predictions.ts` | `hk_predictions`, `hk_prediction_outcomes` (DB triggers refuse UPDATE/DELETE) |
| Video: upload, queue, on-device detection/tracking, reports | `video.ts` + `native/jarvis-native/Hockey.swift` + `src/shared/hockeyVideo.ts` | `hk_videos`, `hk_video_results` |
| Image cache served as `jarvis-media://hockey/…` (allowlisted hosts) | `assets.ts` | `hk_assets` |

| Goaltending, Player DNA, comparables, league translation, regression, lines/chemistry, shot maps, aging | `intel.ts` | `hk_lines`, `hk_shots` (reads `hk_advanced`) |
| Draft-class outcomes, pick value, all-time leaders | `draftintel.ts` | `hk_draft_outcomes`, `hk_history_leaders` |
| Hidden-gem discovery, research autopilot, data quality | `discovery.ts` | `hk_discoveries`, `hk_quality_issues` |
| News network (RSS), rumour verification, injuries, daily briefing | `newsnet.ts` | `hk_news` |
| Teammates, teammate chains, club alumni, world map | `relations.ts` | — |
| Game preparation, AI coaching staff, post-game | `coaching.ts` | — |
| Debate room | `debate.ts` | `hk_debates` |
| Franchise planner, cap sheet, team predictions | `frontoffice.ts` | `hk_team_predictions`, `hk_team_prediction_outcomes` (immutable) |
| Hockey University, personal progress | `university.ts` + `src/shared/hockeyUniversity.ts` | `hk_learning` |

Full status (complete / partial / unavailable, credentials, limitations): `docs/HOCKEY.md`.

Providers (`providers.ts`): NHL (public, key-free), MoneyPuck (non-commercial, credited), Liiga (public, key-free),
Wikidata/Commons (CC0 identity; Commons logos with licence), HockeyTech (league-issued key required; none bundled;
connector unverified until first sync). Leagues without an open feed show identity plus NHL-database career rows.
Knowledge graph: only watched/followed/scouted players, scouting reports, lead predictions and the user's own hockey
profile are ingested (`knowledge/ingest.ts`, types `hockey_*`); the hockey tables stay the source of truth.

### 3.11 Sonic Intelligence (L5) — as built

One `AppModule` (`src/main/sonic/module.ts`); heavy work runs in a worker thread per job (`sonic.worker.ts`,
cancelled by terminating the worker). Migration `0039_sonic`.

| Part | File | Owns tables |
|---|---|---|
| DSP: FFT/IFFT, STFT/ISTFT, spectrogram, biquads, convolution, resampling, time-stretch, pitch-shift, LUFS, true peak, WAV I/O | `dsp.ts` | — |
| Analysis: YIN pitch, partials, spectral features, envelope, onsets, tempo, key, heuristic sound type, interpretation | `analysis.ts` | — |
| Music theory: scales, chords (any scale), voice leading, 20 instruments, 11 genres, song form | `src/shared/sonicTheory.ts` | — |
| Composition: motif from the seed (or a transcribed melody / MIDI idea), development, progressions, parts, regeneration, coherence checks, MIDI import/export mapping, copyright guard | `compose.ts`, `midi.ts` | — |
| Synthesis (additive, subtractive, FM, wavetable, granular, Karplus–Strong, drums, sampler) | `synth.ts` | — |
| Mixer and mastering (EQ, compression, automation, pan, reverb, delay, glue, loudness, limiter) | `mixer.ts` | — |
| Worker operations (analyse, render, laboratory) | `ops.ts` | — |
| Projects, assets + licensing, analyses, compositions + revisions, jobs, export, search | `service.ts` | `sonic_projects`, `sonic_assets`, `sonic_analyses`, `sonic_compositions`, `sonic_revisions`, `sonic_jobs`, `sonic_presets`, `sonic_fts` |
| Model registry (local engines, ElevenLabs SFX/music; unavailable entries with reasons) | `models.ts` | `sonic_models` |

Files live in `<userData>/sonic/projects/<id>/` (owner-only); the window plays them through `jarvis-media://sonic/asset/<id>`.
Chat tools: `src/main/tools/sonic.ts` (`sonic_*`). Workforce: the `sonic` department (Sonic Engineer + 7 agents).
Knowledge graph: `sonic_sound` and `sonic_composition` nodes. Full status: `docs/SONIC.md`.

## 4. Existing versus proposed — retain, merge, refactor, create

| Component | Action | Why |
|---|---|---|
| Job engine | **Retain** | Durable, single scheduler, well tested |
| Tool registry + router | **Retain**, extend with capabilities | Central execution path for every action |
| Orchestrator / Brain runs / Branch registry | **Retain**; branch registry gains a `layer` | Already the brain |
| Knowledge Graph 2.0 | **Retain**; ingest by events (keep the 30-min sweep as a safety net) | Removes polling lag |
| Memory Engine | **Retain** | — |
| Agent Workforce | **Retain**; agents use capabilities (not raw tool lists) in a later phase | — |
| `app.ts` composition root | **Refactor** into modules | Bottleneck, merge-conflict hotspot |
| 7 permission mechanisms | **Merge** behind one Policy Engine (adapters keep domain rules) | One answer, one inbox, one audit |
| Approvals UI (chat cards, Workforce queue, Evolution approvals, parked jobs) | **Merge** into one Approvals inbox (chat cards stay for live prompts) | — |
| Research implementations (6) | **Merge** into a Research Engine service | Shared verification and caching |
| Vector indexes (5) | **Merge** into one vector store with namespaces | One embedding pass, consistent search |
| Workspaces "Knowledge graph" (browser app) and Memory Universe / Knowledge Universe | **Retain** Memory Universe (around the orb) and Knowledge Universe; retire the old graph once the browser app can show the KG | — |
| Document Centre / Library / Archive | **Group** under Archive Intelligence (UI), keep services | **D6** |
| Event bus + outbox | **Create** | §7 |
| Trace ids + structured logs | **Create** | §7 |
| Capability registry | **Create** | §7 |
| Hypothesis Workspace, Content Intelligence, Image Studio, Deployment | **Create later** (optional) | §3 gaps |
| Unreachable "intelligence" mode layout | **Remove** (dead code) | **D2** |

---

## 5. Dependency graph (target)

```
Interfaces (L6) ─► Core Brain (L1) ─► Capability Registry ─► Orchestration (L3)
                                                    │                │
                                                    ▼                ▼
                         Specialist branches (L5) ◄──── Workforce / Job engine
                                │   ▲
                 publish events │   │ read context / request research / ask policy
                                ▼   │
       Central infrastructure (L2): Event bus · KG · Memory · Vectors · Traces · DB
                                ▲
       Shared intelligence (L4): Policy · Research · Self-Improvement · Perception
                                │
       Integrations & execution (L7): native bridge · browsers · Google · Notion · APIs
```

Allowed edges: L6→L1, L1→L3/L4/L5 (via capabilities), L3→L5 (via capabilities), L5→L2/L4/L7 (own
integrations only), L4→L2/L7. **Forbidden**: L5→L5 direct calls (today: Strategy→Engineering
`toProject`, Performance↔Calendar plumbing, TickR↔Finance ledger — these become capabilities/events;
TickR stays inside Financial, so its ledger access is intra-branch and allowed).

---

## 6. Data-flow architecture

**A request ("research X and plan Y")**
Interface → Brain (trace `T` created) → context: Memory + KG (`promptLines`, permission-filtered) →
plan: direct tool calls *or* a Workforce mission → capabilities execute under Policy → results →
events published (`T` attached) → KG/Memory ingest → Nexus live feed and Approvals inbox update →
answer.

**A background change (a new holding, a finished engineering task)**
Branch writes its own tables → publishes `finance.holding.changed` / `engineering.task.completed` to
the outbox → subscribers: KG incremental ingest, Workforce event schedules, workflow rules,
notifications, Nexus feed. Subscribers are idempotent (event id) and replayable from the outbox.

**Cloud ↔ Mac**
Synced entities flow through the existing sync engine; jobs targeted `mac` wait for the Mac
(`waiting_mac`). New: events marked `sync: true` can be relayed so the cloud website shows activity.

---

## 7. Service communication contracts

### 7.1 Module contract (extends today's `AppModule`)

```ts
interface BranchModule extends AppModule {
  id: BranchId; layer: 'core' | 'infrastructure' | 'orchestration' | 'shared' | 'specialist' | 'interface' | 'integration'
  handlers(): Partial<Handlers>                       // RPC (exists)
  runners: Partial<Record<JobKind, Runner>>           // jobs (exists)
  capabilities?(): Capability[]                       // NEW: what the Brain/Workforce may ask of it
  health?(): Promise<Health>                          // NEW: moves branch checks out of brain/branches.ts
  subscribes?: Record<EventType, (e: DomainEvent) => Promise<void>>   // NEW
  briefing?(); afterStart?(); stop?()                 // exist
}
interface Capability {
  name: string; branch: BranchId; description: string
  input: ZodSchema; output?: ZodSchema
  level: 'independent' | 'supervised' | 'restricted'   // same vocabulary as the Workforce
  reversible: boolean | string
  run(input, ctx: { traceId; actor: 'user' | 'jarvis' | `agent:${string}`; signal }): Promise<Result>
}
```

Tools become thin wrappers over capabilities, so chat, the Workforce and other branches call the same
validated, policy-checked function.

### 7.2 Events

```ts
interface DomainEvent { id: string; type: `${branch}.${noun}.${verb}`; at: string; source: BranchId
  subject?: { kind: string; id: string }; data: unknown; traceId?: string; access: Access }
```

Persisted in an `events` outbox table (append-only, pruned after N days), delivered in-process,
at-least-once, idempotent consumers. `MainEvent`'s `data-changed` stays for the UI and is derived from
domain events.

### 7.3 Policy (one entry point)

`policy.authorize({ action, branch, target, level, reversible, actor, traceId }) → allow | ask | deny`
with a reason. Inputs: the user's per-tool modes, the autonomy level, branch rules (engineering risk
assessment, studio spend limits, SII governance levels, documents moves, workforce agent maximums).
Every decision → one `audit` row with the trace id. One **Approvals inbox** stores pending `ask`s
durably (today's chat cards remain for live prompts and write to the same inbox).

### 7.4 Traces and logs

`traceId` created per user request, job or mission; propagated through brain runs, jobs, workforce
tasks, tool activity and audit entries (new nullable `trace_id` columns). Structured log lines:
`{ at, level, traceId, branch, event, msg }`.

### 7.5 Context and memory

`context(query, { branch, access, limit })` from the KG (exists) and `recall()` from Memory (exists)
are the only ways a branch reads cross-domain knowledge — already permission-filtered per branch.

---

## 8. Database and storage recommendations

1. **Keep SQLite as the local system of record** (fast, offline, backed up before migrations). Keep
   per-module table prefixes; add a module ownership table to this document (§12) so no module
   writes another's tables.
2. **Add** `events` (outbox), `traces`, `audit` (unified, or a view over `autonomy_audit`,
   `activity`, `wf_history`, `sii_history`), `approvals` (unified inbox; today's `approvals` table is
   close).
3. **One vector store**: `vectors(namespace, ref, model, dim, vec)` + an in-memory index per
   namespace; migrate memory, KG, library, science and router embeddings into it.
4. **Derived data stays derivable**: the KG can be rebuilt from sources; keep it that way.
5. **Append-only where history matters** (already: KG history, Workforce history, Paper Lab): extend
   to the unified audit.
6. **Cloud**: PostgreSQL remains the hub. What else syncs is a privacy decision (**D5**).

---

## 9. Migration plan

Each step is additive, behind the existing tests, and reversible (git tag before each merge;
database backup before each migration).

1. Add infrastructure tables (`events`, `traces`, unified `approvals` view) — no behaviour change.
2. Introduce the event bus; have modules **publish** alongside today's callbacks (dual-write).
3. Move consumers (KG ingest, Workforce triggers, workflow rules) to events; then remove the callbacks.
4. Policy engine in **shadow mode**: compute decisions next to today's checks, log differences; switch
   over only when a parity test suite shows identical outcomes (or intended, approved differences).
5. Extract branches from `app.ts` one at a time into modules (finance+market+paper; performance;
   science; archive+documents+library; studio+tools-studio+looks; web+browser; chess+visual; voice;
   system/native; plugins/google), moving their handlers and health checks with them.
6. Capabilities: wrap tools per branch; Workforce agents switch from tool lists to capabilities.
7. Vector store migration (re-embed or copy vectors; keep old indexes until search parity is shown).

---

## 10. Risk assessment

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Refactoring `app.ts` breaks wiring | Medium | High | One branch per change; full unit + e2e suites; tags for rollback |
| Policy unification silently loosens a rule | Low–Medium | Very high | Shadow mode + parity matrix tests before switching; never loosen without your approval |
| Events processed twice / lost | Medium | Medium | Outbox with ids; idempotent consumers; replay tests |
| Migrations on the real database | Low | High | Automatic pre-migration backup (exists); read-only rehearsal on a copy |
| Performance regression (event fan-out, vector migration) | Low | Medium | Existing bench config; measure before/after |
| Cloud sync scope leaks private data | Low | High | Explicit per-entity decision (D5); access tags travel with events |
| Scope creep from "create later" features | High | Medium | Keep them out of the foundation phases |

---

## 11. Implementation phases

| Phase | Content | Exit criteria |
|---|---|---|
| 0 | This audit; decisions D1–D8; module ownership table | Decisions recorded |
| 1 Foundations | Event bus + outbox, trace ids, structured logs; dual-write events from KG-relevant branches | KG ingests incrementally; replay test passes |
| 2 One policy | Policy engine (shadow → live), unified audit, one Approvals inbox (UI in Standby and Nexus) | Parity suite green; every action has one audit row |
| 3 Modules | Extract branches from `app.ts` (≈10 steps) with health checks | `app.ts` < 1,000 lines; no behaviour change |
| 4 Shared services | Research Engine (search, read, cite, verify) and shared vector store | Web, Strategy, Workforce, SII, Science use it |
| 5 Capabilities | Capability registry; tools and Workforce agents use it; Brain plans over capabilities | Cross-branch calls only via capabilities/events |
| 6 Nexus | Around the existing orb: agent activity, timelines, research and documents as knowledge connections; Memory click opens the memory universe (exists) with a KG layer | Visual checks + e2e |
| 7 Placement | Branch registry and navigation regrouped by layer and branch (labels only), naming (D1, D3) | UI review with you |

---

## 12. Testing and validation plan

- **Regression gate** for every phase: `npx vitest run --project unit` (677 tests) and the 43 Playwright
  e2e tests, in throwaway profiles only.
- **Contract tests** per module: capabilities validate input/output, publish documented events, report
  health.
- **Event tests**: ordering, idempotency, replay from the outbox after a simulated crash.
- **Policy parity matrix**: every tool × autonomy level × branch rule → same decision as today (or a
  listed, approved difference).
- **Migration rehearsal** on a backup copy of the real database (read-only access to the original).
- **Performance**: existing bench suite before/after for chat latency, KG context lookup and job
  throughput.
- **UI**: screenshots of Standby, Voice, Nexus, Command and every branch view compared before/after
  (the orb and visual identity unchanged).

### Module ownership (who may write which tables)

| Module | Tables |
|---|---|
| Core/chat | `conversations`, `messages`, `episodes`, `brain_runs`, `activity`, `approvals` |
| Memory | `memories*` | 
| Knowledge Graph | `kg_*` |
| Workforce | `wf_*` |
| Jobs | `jobs`, `job_events` |
| Financial | `fin_*`, `paper_*` (Paper Lab writes only `paper_*`) |
| Engineering / Strategy / Autonomy | `eng_*`, `strat_*`, `autonomy_*` |
| Self-Improvement | `sii_*`, `hd_*` |
| Science | `sci_*` |
| Others | their prefixes (`media_` for the Archive, `studio_`, `doc_`, `perf_`/`goal_`/`habit_`, `chess_`, `looks_`, `web_`, `videos`, `visual_`, `tool_`) |

---

## Decisions that need you

- **D1 — MoneyPilot.** There is no feature called MoneyPilot. Should it be the name for the
  personal-finance half of Financial Intelligence (accounts, transactions, budgets, forecasts,
  subscriptions, reports), or is it something new?
- **D2 — "The previously specified top-bar Intel section."** The Intel mode was already replaced by
  Nexus in the mode switcher; an unreachable "intelligence" layout remains in the code. Is removing
  that dead layout what you mean, or a different element (e.g. the Intelligence / Financial /
  Performance tabs at the top of full-screen branch views)?
- **D3 — Homes for unlisted parts**: Strategic Intelligence (opportunity discovery), Looks, Visual
  learning lessons. Proposed: Strategy → shared Research Engine consumer (or a Business branch), Looks
  → Performance (personal), Visual lessons → Learning.
- **D4 — One Approvals inbox** replacing the separate Workforce, Evolution and parked-job approval
  screens (live chat approval cards stay). Yes/no?
- **D5 — Cloud scope.** Which Mac-only systems may sync or run in the cloud (Knowledge Graph,
  Workforce missions, Paper Lab, Finance)? Default proposal: none of the financial data; KG and
  missions only if you want them on the website.
- **D6 — Archive.** Group Document Centre, Second Brain library and Archive under one Archive
  Intelligence entry (services unchanged)?
- **D7 — Two browsers.** Keep both JARVIS's own browser (Web Intelligence) and Safari automation, or
  retire one?
- **D8 — Start Phase 1** (event bus, trace ids, structured logs) now?
