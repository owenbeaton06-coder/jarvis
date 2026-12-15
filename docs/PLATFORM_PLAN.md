# JARVIS platform: audit and phased plan (2026-11-29)

This plan answers the "Complete Platform Expansion" brief. It builds on [WEB_PLATFORM.md](WEB_PLATFORM.md) (accounts and sync) and [ROADMAP.md](ROADMAP.md) (the personal-AI phases).

## 1. Architecture assessment

| Layer | What exists |
| --- | --- |
| **macOS app** | Electron 45, electron-vite, React 19, Tailwind 4 and Zustand. The main process holds all logic and secrets. The renderer talks to it through one typed, allow-listed RPC bridge (`window.jarvis`). |
| **Local data** | SQLite (better-sqlite3 and Drizzle) with FTS5 search, semantic embeddings computed on the Mac, append-only migrations (currently 4), and a Keychain vault. |
| **Intelligence core** | Provider-neutral `LLMProvider` (Groq by default, plus Anthropic, OpenAI and custom endpoints), the streaming `Orchestrator` tool loop, the `ToolRegistry` (65 tools, risk tiers, approvals, activity log), `MemoryService` (hybrid recall, episodes), `IntelService` (research reports) and the briefing. |
| **Shared core** | `src/main/core/handlers.ts` holds the platform-independent RPC handlers, used by both the Mac app and the server. |
| **Account server** | `server/`: Fastify. Supabase Auth with JWKS verification and live session checks. The PostgreSQL hub (`jarvis` schema) holds synced records, encrypted keys, devices and conflicts. Per-user workspaces reuse the shared core with browser-safe tools only. Live events over WebSocket. |
| **Website** | `src/web`: the same React interface with a web bridge, Supabase sign-in and a responsive shell with phone tabs. |
| **Sync** | Offline-first. Trigger-tracked changes, a three-way merging engine shared by the Mac and the server, field-level conflicts, conflict copies and notifications. |

The central-intelligence requirement is met by design: every surface (chat, research, briefing, memory, projects, and future agents and workflows) goes through one Orchestrator, one memory service and one tool registry, behind interfaces. New capabilities are added as tools and services, not as separate AI systems.

## 2. Inventory of what exists

**Working and verified (with tests or live checks):**

- **Chat:** streaming chat with tools and approvals. Conversation history with rolling summaries.
- **Memory:** semantic long-term memory with categories, importance, temporary items, a review queue for sensitive details, editing and deletion, and past-conversation summaries.
- **Productivity:** tasks, notes and projects. A notification list with sync.
- **Information:** web search, research reports with citations, news, weather and the daily briefing (on demand).
- **Voice:** the "Hey JARVIS" wake word on the Mac, barge-in on the wake word, the JARVIS Original Voice (on-device) and macOS voices, and Groq or on-device transcription.
- **Mac control:** open apps and URLs, a dev-environment launcher, approved shell and scripts, file read, create, move and trash, Spotlight search, media and volume.
- **macOS Calendar and Reminders** (EventKit): list, create and edit.
- **System monitor:** CPU, memory, disk, battery, network and apps, with sparklines.
- **Menu-bar tray and global hotkey.**
- **Accounts:** sign-up, sign-in, reset, profile, email and password changes, devices and sessions, and account deletion. Sync between the Mac and the web, keys shared once, and the website. All tested end to end with a local auth stand-in.

**Built, but not verified against the real service:**

- **Gmail and Google Calendar.** The code is complete (PKCE OAuth with a loopback redirect, scope checks, reconnect, refresh tokens in the Keychain) and covered by unit tests. It has never connected live, because no Google OAuth client has been entered.
- **Supabase Auth in production:** email delivery, the `auth.sessions` checks and admin account deletion. Locally these were exercised against a stand-in only.

**Broken or missing infrastructure:**

- **Not deployed:** there is no Supabase project or host yet. The website runs only on this Mac.
- **Unsigned app:** the build is not code-signed or notarized (no Developer ID on this Mac), and there is no public download.
- **Gmail and Calendar are Mac-only.** The website has no server-side Google OAuth yet.

## 3. Gaps against the brief

| Area | State |
| --- | --- |
| Marketing site, pricing, download centre, documentation, demo | Missing |
| Subscriptions, entitlements, usage metering, billing | Missing |
| Conversation timeline (bookmarks, filters) | Partial: conversations and episode summaries exist |
| Personalized AI profile dashboard | Partial: profile settings and memory categories exist |
| Daily briefing schedule, morning notification, spoken briefing | Partial: on-demand only |
| Research PDF export, reliability and contradiction analysis | Partial: research reports exist |
| Second Brain file index | Missing |
| Knowledge graph | Missing |
| Vision (camera snapshot and live, spatial) | Missing |
| Screen awareness | Missing |
| Floating desktop companion | Missing: the hotkey and tray exist |
| Agent mode and multi-agent | Missing: the multi-step tool loop exists |
| Workflow builder | Missing |
| Financial intelligence | Missing |
| Digital World dashboard | Missing: news and weather exist |
| Notification centre settings (priority, quiet hours) | Partial |
| Voice: barge-in by speaking, whisper mode | Partial |

## 4. Architecture for the expanded platform

**Commercial layer (server):**

- **`plans.ts`:** tiers, prices, features and limits, overridable through `JARVIS_PLANS_JSON` so nothing is hardcoded in the apps.
- **Entitlements:** `entitlements(user)` is computed on the server from the subscription.
- **Metering:** a `usage` table, per user, metric and day.
- **Enforcement:** checks run in the server before AI calls, research and sync. This is backend enforcement, not hidden buttons.

**Billing.** Billing goes through Stripe Checkout and the Customer Portal using Stripe's REST API, and plan changes arrive by signed webhook. Stripe owns card data, the server never sees it, and every change is confirmed on Stripe's own pages.

**Hosted AI.** Subscribers use the operator's AI key on the server, metered by tier. A user can still bring their own keys: the Mac always can, and on the web that is unlimited by tier.

**Desktop entitlements.** The server issues a signed (ES256) entitlement token that the Mac verifies offline. Pro and Ultra features that run locally check it. This is honest gating, but a locally modified app could bypass it, as with any client-side licence. Server-side features cannot be bypassed.

**Public site.** `/` is the home page, plus `/features`, `/pricing`, `/download`, `/docs` and `/demo`. `/app` is the web app, and `/account` is billing. All of it is one bundle, so pages share the design system, and the web app loads lazily.

**Demo.** An anonymous endpoint with no tools and no data access, using the operator key. It is rate-limited per IP and per day, with a global daily cap, short answers and capped input length.

**Downloads.** A releases manifest (version, file, size, SHA-256, minimum macOS, notes) is served from the server. Files come from a releases folder or an external URL.

**Future modules** plug into the same core as services plus tools:

- Vision: camera frames to the multimodal provider.
- Screen awareness: `desktopCapturer`.
- Companion: a frameless always-on-top window.
- Agents: a planner over the registry, with per-agent tool allow-lists.
- Workflows: a stored graph, run by an executor over the same tools with the same approvals.
- Finance: read-only providers.
- Knowledge graph: derived from records with explicit links only.

## 5. Phases (this brief's numbering)

| Phase | Contents | Status |
| --- | --- | --- |
| **1: Foundation** | Audit, shared backend, website infrastructure, accounts, sync, memory, Gmail and Calendar reliability | Done except deployment and live Google verification. Both need the user's accounts. |
| **2: Commercial platform** | Marketing site, demo, download centre, account and billing portal, subscriptions, metering, entitlements | Built and tested locally (see below). Live Stripe, notarization and hosting need the user's accounts. |
| **3: Core intelligence** | Timeline, AI profile, scheduled briefing, Research Mode upgrades, Second Brain, Project Intelligence, knowledge graph | Built and tested (see below) |
| 4: Visual and desktop | Vision (snapshot, live, spatial), screen awareness, floating companion, system monitor upgrades | |
| 5: Automation | Workflow builder, computer automation runner, Agent Mode, multi-agent, proactive notifications | |
| 6: Advanced | Financial intelligence, Digital World, personalization, integrations, performance | |
| 7: Testing and refinement | | |

Each phase ends with tests, a regression run, and a report of what is verified versus built-only.

## 6. External services the user must set up

| Service | Needed for | Cost |
| --- | --- | --- |
| Supabase project | Accounts and database | Free tier |
| Host (Fly.io recommended) | Server and website | About US$2–5 a month |
| Domain (optional) | A real address, for example jarvis.yourname.com | About US$15 a year |
| Stripe account | Subscriptions. Test mode first. Prices are created in Stripe; the IDs go in server configuration. | Per transaction |
| Operator AI key (Groq) | Hosted AI for subscribers and the website demo | Usage-based |
| Apple Developer Program | Code signing and notarization, so downloads open without Gatekeeper warnings | US$99 a year |
| Google Cloud OAuth client | Gmail and Calendar. A Desktop client for the Mac. A Web client for the website (Phase 3). Google verification is needed before the public can use Gmail scopes. | Free; verification takes time |
| Market data provider (Phase 6) | Stock prices | Free tiers exist |
| Bank aggregation (Phase 6) | Read-only bank and card data, for example Plaid or Flinks in Canada | Business approval required |

## Phase 2 report (2026-11-29)

**Built and verified locally:**

- **Plans** (`server/src/plans.ts`): four tiers at the proposed CAD prices. Prices, highlights and limits can be overridden with `JARVIS_PLANS_JSON`, and Stripe price ids come from the environment.
- **Entitlements and metering, enforced on the server:**
  - Hosted AI messages and research are counted per day with atomic limits. Concurrent requests cannot overshoot, and a refused request is never sent to the AI or counted.
  - Users with their own keys are never metered.
  - The memory limit is enforced in `MemoryService`.
  - Mac sync and key export require Plus or above (HTTP 402 with a clear message).
  - The operator's keys are lent only to entitled accounts. The server's environment is never a fallback.
- **Stripe:**
  - Checkout for new subscriptions. The Customer Portal for plan changes, where Stripe shows the proration first, as well as cancellation, cards and invoices.
  - Signed, fresh and idempotent webhooks are the only way a plan changes.
  - Plan changes notify the user on every device.
  - Payment history in the account.
- **Account portal:** Settings → Account → Subscription, on the Mac and the web, shows plan, renewal, usage meters, plan cards, invoices and a billing link.
- **Public website:**
  - Home, features (available versus clearly labelled "in development"), pricing (from the server, with a comparison table and FAQ), download centre, documentation and a live demo.
  - Real product screenshots.
  - Responsive at phone width with no sideways scrolling, checked on every page.
- **Demo:** an anonymous endpoint with no tools or data. It is limited per visitor and per day, with a global cap and a 1,200-character input limit. Validation happens before metering.
- **Download centre:**
  - `npm run release` builds a real DMG (macOS 14 and later, Apple silicon), records its size and SHA-256, and writes the release notes.
  - The server serves only files listed in the manifest.
  - The public build bundles only the base Whisper model, and the release builds into its own folder.
  - Linux and Windows onnxruntime binaries are excluded from all Mac builds.
- **Fixes found while testing:**
  - The project open-task count used an unqualified id.
  - The Swift helper compiled for the build machine's macOS version; it now targets macOS 14.
  - The demo crashed on navigation, because newer Chrome returns a Promise from `scrollIntoView`.
  - The home page overflowed on phones.
  - The demo counted invalid input against the visitor's allowance.

**Tests:**

| Suite | Result |
| --- | --- |
| Unit and server tests | 187 passed |
| End-to-end tests | 24 passed |

The server tests include plans, metering, enforcement, Stripe webhooks, checkout and portal routing, and demo limits. The end-to-end tests include the public site, a real DMG download and plan enforcement.

**Not verified, because it needs the user's accounts:**

- Live Stripe checkout and webhooks. They were tested with a stand-in Stripe client and HMAC signatures computed by the test.
- Live demo answers. They were tested with a stand-in for the model API.
- Notarization, which needs an Apple Developer ID. The current DMG is ad-hoc signed, and the download page says so.
- Hosting, Supabase and the real domain.

## Phase 3 report (2026-11-30)

**Built:**

- **Shared intelligence layer** (`src/main/core/intelligence.ts`): one module behind the timeline, profile, knowledge graph and project overviews. It runs on both the Mac and the website, and the assistant's tools use it too. Connections come only from evidence: an assignment, the conversation where something was learned or produced, or a literal mention of a project's name.
- **Workspaces:** opened from the top bar on both platforms, and laid out for phones.
  - **Timeline:** conversations, decisions and goals, saved information, completed tasks, projects, research and notes, plus deadlines ahead. Search reaches inside past conversations. Filters by date, kind, project and bookmark. Bookmarks sync. Every item opens where it lives.
  - **Projects:** progress, deadline, editable milestones, overdue work, likely blockers, missing information, upcoming items, and related decisions, conversations, notes and research. "Ask JARVIS" buttons answer what's next, summarize progress, and say what's left, using the new `project_overview` tool.
  - **Profile:** identity and style settings. What JARVIS learned, by category, each item showing where it came from and editable or deletable. Most-used tools, measured from the activity log. Recent topics. Reset one category or everything.
  - **Knowledge graph:** an interactive force layout with search, type filters, a details panel and Open actions.
  - **Second Brain** (Mac): an index of authorized folders covering PDF, Word, RTF, Pages, Markdown, text and code. It splits documents into passages, searches them by meaning on the Mac and by keyword, and finds duplicates. It refreshes every 30 minutes and never modifies files. The `library_search` tool, with scope `everything`, also searches notes, memories, projects, tasks, conversations and research.
- **Briefing:**
  - A schedule: a time, a notification and an optional spoken version, delivered once a day on each Mac.
  - A projects section.
  - Follow-up questions from the panel.
- **Research Mode:**
  - Every web report ends with Confidence (established versus uncertain), Where sources disagree, and Source reliability.
  - PDF export: printed by the Mac in an isolated, script-free window, or the browser print dialog on the website.
  - Follow-up questions about a report.

**Tests:**

| Suite | Result |
| --- | --- |
| Unit and server tests | 201 passed |
| End-to-end tests | 26 passed |

They include the timeline, profile, the graph's evidence-only rule, project overview, Second Brain indexing and search on real files (including folder scoping, duplicates, removal and files left unmodified), sync of bookmarks and milestones, and a workspaces end-to-end test in the real app. Migration 5 was rehearsed on a copy of the user's real database.

**Not verified live:**

- The scheduled briefing has not fired at its real time. The logic is in place but not unit-tested.
- PDF export has no automated test, because the save dialog is native.
- The quality of the reliability sections depends on the model. They are produced by the prompt, with no separate checker.
