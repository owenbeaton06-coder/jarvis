# JARVIS release notes

## 0.16.0 — Parallel execution

- **Several tasks in one request.** Write them as a list in Intelligence Centre → Tasks, or ask in chat. Choose the agent, priority, deadline, what waits for what and what must not run together, or leave it to JARVIS.
- **Up to five agents at the same time** (1 to 10 in the settings). Before, it was one or two.
- **A live dashboard:** tasks by state, the graph with the chain that decides the end, a timeline of when each task really ran, resources and a full log per task.
- **Controls that work on running tasks:** pause, continue, cancel, try again, priority, deadline and another agent.
- **JARVIS follows the load.** Fewer agents on a busy Mac, fewer AI requests when your provider asks to slow down.
- **Agents help each other while they work:** they share findings, ask each other and pass on what they cannot do.
- **One report,** with contradictions shown, repeated text removed, figures checked and a link to every original result.
- **After a restart** unfinished tasks continue, and nothing finished is done again.
- **Exact table work.** Add a table to a task; the figures are computed, not guessed.
- **Security fix:** a “Look only” device could pause, cancel or start a waiting mission. It can only watch now.
- Details: docs/PARALLEL_EXECUTION.md.

## 0.15.0 — Intelligence Centre

- **Intelligence Centre.** One screen with nine sections: overview, agents, tasks, objectives, strategy, improvement, research, history and diagnostics.
- **Everything that needs you in one list,** with the buttons to answer it.
- **Five new agents:** Strategic Planning, Personal Assistant, Memory Management, Data Analysis and File Intelligence. JARVIS now has 49 agents in 7 departments.
- **Long-term objectives.** JARVIS plans milestones, you give them to agents, and it says when you fall behind and what would help. Only you mark something as finished.
- **Decisions.** Options are scored with risks and a best and worst case. You can change every score, and your choice stays in the history.
- **Research pipeline.** From question to conclusion, with exact quotes, conflicts between sources and a memory you approve.
- **Daily and weekly reports,** which can be saved as text or as a table.
- **The intelligence bus.** JARVIS's systems pass work to each other by fixed rules, and every message is recorded.
- **Fixed:** the Cybersecurity agent was missing in installations made before it existed. It is added at the next start.
- **Agents rest** when the Mac is very busy or the battery is low, and the same mission cannot run twice.
- Details: docs/INTELLIGENCE_CENTRE.md.

## 0.14.1

- **Local builds are signed with this Mac's own certificate** (`scripts/setup-signing.sh`). The certificate is not marked as trusted, and public releases never use it. It does not stop the Keychain question after an update: macOS lists the Keychain item's allowed apps by exact build unless the app is signed with an Apple team. Choose “Always Allow” once per update.
- **Clearer message when macOS locks the saved keys.** After an update macOS can block JARVIS from its secure storage. JARVIS used to say “paste the key again”; it now says the key is still there and how to unlock it. Signing in says the same.
- **Tidier start-up.** What each service is given at start-up moved out of the main file into `src/main/wiring/`. The main file is now about 2,190 lines, half of what it was in 0.13.0. Nothing changes in how JARVIS works.
- **Measured:** the status of all systems takes about a third of the time it took in 0.13.0 (about 45 ms instead of 140 ms on a copy of real data).

## 0.14.0 — Tightened and tidied

- **Security fix: “Look only” now really is look only.** Your other devices can read an exact list of screens from your Mac. Before, JARVIS blocked words such as “delete”, and some requests that change or decide something got through, such as answering an approval. It needed your account and the setting turned on; it is off unless you turn it on.
- **Operations on the website.** With Look only on, the website shows Operations, Timeline, Workflows, App Health and Research from your Mac. Changes are still made on the Mac.
- **Package checks for more projects.** Python, Rust, Go, Ruby, PHP, Yarn and pnpm, besides npm. Packages that may be private are counted, never named.
- **Less work in the background.** The status of all systems was worked out from scratch several times a minute. It is now shared and kept for a short while, and App Health shows how long each part takes.
- **Small fixes.** Settings no longer opens by itself on the website when the window changes between the desktop and phone layouts. The scroll bar no longer covers the Intelligence Centre tabs.
- **Tidier inside.** The main file went from 4,290 to about 2,750 lines, and no part of JARVIS depends on another in a circle any more.

## 0.13.0 — Operations

- **Search and commands (⌘K).** Search tasks, notes, memories, projects, people, files, reports, research, Notion, conversations, workflows and the Knowledge Graph in one box, open any feature, or type what you want: "create task call the bank tomorrow", "check whether any automations have failed". Anything that changes something shows what it will do and waits for a yes. All Features moved to ⇧⌘K.
- **Operations.** A tab in the Command Centre with agents, automations, projects, memory, discoveries, connections, security, this Mac and JARVIS itself. A part that cannot be read says why.
- **Timeline.** What every part of JARVIS did, in one list, filtered by kind, part, project, period and words.
- **Workflows.** Draw an automation: what starts it, conditions, waits, questions, retries and actions. Eight ready-made ones, all switched off until you turn them on. Test one without doing anything for real, see every step of every run, try again from where it failed, bring back an earlier version. Steps that change something through a tool ask you every time.
- **Research Workspace.** Questions, hypotheses, sources with a credibility score and its reasons, findings linked as evidence, contradictions, notes and conclusions. DOIs are looked up in Crossref. AI suggestions must quote the text and count for nothing until you accept them. Exports text, references and BibTeX, and joins the Knowledge Graph.
- **App Health.** Checks of JARVIS's own parts, slow and failing requests, known flaws in its packages (and in an npm project you choose), recommendations with evidence, and a map of how JARVIS is built.
- **Relevant here.** A side panel with memories, graph entries, tasks and events about what is open, and why each was chosen.
- **Fewer notifications.** Routine background jobs that finish normally no longer notify you. Failures still do. Operations has "Mark all as read".
- **Sturdier.** A screen that breaks shows a message and a retry instead of blanking the app. The code is now linted, and dead code the linter found was removed.
- Details: docs/OPERATIONS.md.

## 0.12.0 — Cybersecurity Centre

- **Security score with reasons.** Six areas, each with its own score. Areas JARVIS cannot see lower the "seeing" figure and never count as safe. An open serious finding limits the score.
- **Accounts.** A checklist per account for two-step verification, passkeys, recovery details, unique password, connected apps and signed-in devices, with links to each company's own page. What JARVIS read itself and what you ticked are always labelled apart. GitHub can be read directly with a read-only token.
- **Credentials.** Checks a password against known leaks without sending it, watches addresses for breaches (needs your own Have I Been Pwned key), finds keys left in the project folders you choose, and reminds you to change old ones. Keys and passwords are never stored or shown.
- **Devices, permissions and network.** Mac protections, macOS and app updates against public lists of exploited flaws, startup items, signed-in devices, app permissions, browser extensions and live connections against threat lists.
- **Threats and incident response.** Findings join Anomaly Detection's engine, so there is one list, one history and one sealed audit log. A security agent gathers evidence, says what is verified and what is only suspected, and writes a response plan and an incident report. Every change waits for your approval.
- **Everywhere else.** Security map and Knowledge Graph links, chat and voice, a Cybersecurity Agent in the workforce, the `security.alert` automation trigger, a daily check and a weekly report.

## 0.11.0 (2026-12-24)

- **Notion Intelligence.** Open it from All features. Connect with one token; JARVIS sees only the pages you share with it in Notion.
  - **Ask:** “What projects am I currently working on?”, “What are my outstanding tasks?”, “What should I prioritise?”. Facts come with the page they are from. Conclusions are shown apart and say whether JARVIS's rules or your AI drew them.
  - **Search** by title, words and meaning, with filters and the reason each page matches.
  - **Reads whole pages:** nested lists, toggles, columns, tables, to-dos, sub-pages and every readable property. What Notion's API does not share is named, not skipped.
  - **Databases, related pages and changes:** entries with their columns, relations stated in Notion kept apart from links JARVIS worked out, and a list of new, edited, removed and trashed pages.
  - **Follows Notion:** checks for edits every 10 minutes and reads only what changed. A page leaves the index only after Notion confirms it is gone.
  - **Everywhere else in JARVIS:** chat and agents can ask Notion, projects, tasks, goals, people and deadlines appear in the Knowledge Graph with links back, and automations can start when something changes in Notion.
- **Notion is now read-only by default.** Creating pages, adding text, and the Knowledge Graph and report exports to Notion work only after you turn on “Allow changes in Notion”.
- Notion requests are paced, wait when Notion asks, and retry after hiccups.

## 0.10.0 (2026-12-24)

- **Universal File Intelligence.** Open it from All features. JARVIS reads only the folders you choose, on this computer.
  - **Search in plain words:** “my latest financial spreadsheets”, “documents I modified last month”. It matches names, words and meaning, and says why each file matches.
  - **Reads more:** Excel, PowerPoint, OpenDocument, EPUB and archive listings join PDF, Word and text. Scanned PDFs and pictures are read with text recognition on your Mac.
  - **Document Intelligence:** summaries in the document's own words, key points, topics, people, dates and deadlines, table analysis, comparisons, and answers from several documents with sources. An AI is optional and asked only after you confirm.
  - **Duplicates:** identical files, nearly the same text, similar pictures, versions and matching names, with the space they use.
  - **Organization Centre:** suggested folders, names and groupings. You see every step first, only ticked steps run, and moves can be undone.
  - **Relationships:** versions, shared subjects, people, figures and projects, each with its reason, also in the Knowledge Graph.
  - **Follows changes** as they happen, with exclusions, schedules, progress, a log and a read-only mode.
  - Files that look sensitive (passwords, cards, identity, health, banking) are listed by name only.
- **Safer removal of copies:** right before a copy goes to the Trash, JARVIS checks again that the one being kept is still there and still identical.
- Document Centre no longer sends excerpts of sensitive-looking files to your AI.

## 0.9.0 (2026-12-24)

- **Anomaly Detection 2.0.** Built on 0.8.0; your findings, rules and decisions stay.
  - **Predictions:** disk filling up, memory leaks, slow rises in processor or memory use, apps getting heavier, battery drain, uploads, and problems likely to return. Each shows its evidence, confidence, likely consequences, prevention, and a time range when the data supports one. JARVIS later checks whether each came true and shows the score.
  - **Investigation agent:** looks into medium and more serious findings by itself, ranks causes by evidence for and against, recommends what to do, and checks again after 10 minutes, an hour and six hours.
  - **Digital health score** for seven areas, with reasons. What JARVIS can't see lowers visibility, never the score.
  - **Processes:** location, maker, parent, processor, memory, disk and network use, history, and a plain verdict that keeps “unfamiliar” apart from “harmful”.
  - **Timeline, workflows and reports:** filter everything that happened; choose what JARVIS does after a finding; daily, weekly, security, recurring, prediction, investigation and speed reports.
  - **Learning you can inspect:** see and reset what is normal per app, blind spots, suggested rules, and whether earlier fixes worked. Automations that run just before a slowdown are pointed out.
  - Ending a program or moving a file still always needs your approval. Automatic AI readings are off unless you turn them on.
- **Faster process list:** each app's maker is checked once instead of once per helper process.
- **Record a trade from Claude Code** with `scripts/jarvis-cli.sh trade`; it can be undone in TickR.

## 0.8.0 (2026-12-24)

- **Anomaly Detection.** JARVIS learns what is normal for this Mac and your records, and explains what is not. Every finding shows how serious it is and, separately, how sure JARVIS is.
  - **Monitors:** CPU, memory, GPU and traffic; app behaviour and memory leaks; unfamiliar programs; heat, battery and disk; crashes; macOS security settings; sign-ins and accounts on this Mac; network connections; folders you choose; imported transactions, your portfolio and financial records; and your own rules.
  - **Investigations:** related signals are grouped into one report with evidence, a timeline, possible explanations and what to do.
  - **Relationship map, history and accuracy**, with accuracy based only on findings you reviewed.
  - **Nothing is changed without approval.** Each action shows its effect and how to undo it first, and is written to a record that can't be edited.
  - **Notifications:** critical and high at once, medium grouped, plus daily and weekly summaries.
  - **Honest gaps:** exact temperatures, which app opened a file, online-account sign-ins and live bank activity are listed as unavailable. App permissions need Full Disk Access.
  - Network addresses are compared on this Mac with public threat lists (abuse.ch, Spamhaus, Emerging Threats). Your connections are not sent anywhere.
- **Fix:** System Intelligence history no longer stores impossible network speeds.
- **Fix:** the website's own pictures and code files no longer count toward its request limit, so moving around quickly can't lock you out.

## 0.7.0 (2026-12-23)

- **World Simulator 2.0.** Twelve sections built on the existing simulator; earlier scenarios still open. Results are model projections with ranges, not forecasts.
  - **Domino effect:** a clickable network and an animated map show how a change spreads from the event to the country, its trade partners and their partners.
  - **Country development:** ten policy levers compared with a baseline, with debt and other trade-offs.
  - **Trade and supply chains:** observed trade for about 180 countries, import dependence by product, shipping chokepoints, and a test of what breaks when a supplier cuts back.
  - **Technology, disasters and resource discovery:** each with adjustable assumptions and published ranges.
  - **Global power index:** you set the weights; every score is explained.
  - **Futures to 2100, alternative history and a world timeline** of about 60 documented events linked to simulations. Alternative history is always marked speculative.
  - **World builder:** draw, save and simulate fictional countries.
  - **Scenario lab:** projects, notes, duplicates, comparison of up to six scenarios, run history, suggestions, and export as a report, CSV or JSON.
  - **Ask box and chat:** for example, “compare three energy policies for Germany”.
- **More accurate model.** Effects now spread through observed trade where it exists. When a temporary oil-price change ends, its drag on growth now ends too; before, it stayed forever. Sensitivity analysis shows which assumptions matter most. Results saved in 0.6.0 may differ if you run them again.
- **New data sources**, all free and without a key: UN Comtrade (through the World Bank's WITS), IMF World Economic Outlook, Our World in Data and 29 more World Bank indicators.
- **Charts:** labels at the ends of lines no longer overlap.

## 0.6.0 (2026-12-23)

- **World Simulator.** A 3D globe and a 2D map of 217 countries, coloured by any of 33 World Bank indicators, with a detail panel per country (latest values with year and source, ten-year history, world rank, memberships, exposure to shipping chokepoints).
- **Scenario builder.** Eleven shock types (GDP growth, commodity prices, free-trade agreements, sanctions, birth rates, shipping-route closures, interest rates, currency moves, government spending, migration, political stability) across several countries, with sliders and a 1–30 year horizon. Five ready-made examples.
- **Results.** Baseline vs scenario charts with p10–p90 uncertainty bands from a Monte Carlo run, short/medium/long-term tables, regional and global effects, most-affected countries, geopolitical implications, confidence and the full list of assumptions. Real data, assumptions and projections are labelled separately.
- **Saved scenarios and side-by-side comparison**, plus a "world_sim" tool so JARVIS can run, explain and answer follow-ups about scenarios in chat. Scenarios appear in the Knowledge Graph.
- Data: World Bank indicators API and Yahoo commodity prices, stored with timestamps and sources; missing values are left blank, never filled in.

## 0.5.1 (2026-12-23)

- **Claude Code usage: total tokens.** A Total tokens card (with the response count), a Total column in the breakdown table, and today's tokens on the Intelligence Centre widget.

## 0.5.0 (2026-12-23)

- **Lighter animations.** A Full / Lite button in the top bar. Lite caps the animated core at 24 fps, turns off the glass blur and stops looping effects, which cuts JARVIS's own CPU use roughly in half.
- **Exoplanet Research Laboratory** (Planet Discovery 2.0). It uses NASA Exoplanet Archive data on about 6,500 confirmed planets, 8,200 TESS candidates and 9,600 Kepler candidates, plus JARVIS's own TESS signals.
  - **Discovery feed:** search, filters, sorting by significance, your own collection, and side-by-side comparison.
  - **Candidate Laboratory:** every value is labelled measured, estimated or unknown. It includes a to-scale system diagram with the habitable zone, false-positive checks, evidence numbered for citation, and related papers.
  - **Six-stage classification:** stages run from New Candidate to Confirmed Planet, with a full history. JARVIS only recommends changes; confirmation comes only from NASA records.
  - **Habitability Index:** a transparent model with adjustable weights and confidence levels. It ranks targets for habitability research and is not evidence of life.
  - **Research missions:** start from a template, a JARVIS suggestion or your own words. They run locally at no cost.
  - **Weekly pick:** a Most Interesting Candidate is chosen each week, with an archive of past picks.
  - **Reports:** evidence-based research reports with references, optional AI conclusions that must cite their evidence, and PDF export.
  - **Integration:** a research archive, plus links to JARVIS chat and voice and the Knowledge Graph.

## 0.4.2 (2026-12-22)

- **Knowledge Graph 2.1.**
  - **More connected:** contacts (where people work and live, how you know them, your interactions) and Development Centre tasks are now part of the graph. New memories, contacts, tasks and notes appear within about 15 seconds instead of 30 minutes.
  - **New relationship types:** works at, knows, involves, inspired by, blocked by, references and located in, plus your own types.
  - **Curation:** create your own entities (with custom types and tags), edit them, merge duplicates (reversible) and retire things that are no longer true. Every change is kept in history.
  - **Time travel:** see what JARVIS knew about something on a past date, and everything that changed since.
  - **Analytics:** growth over time, what the graph holds, most-connected entities and the newest connections.
  - **Integrity:** an integrity check with one-click repair, and filters by relationship type, source and tag.
  - **Ask JARVIS:** “what did I know about X three months ago?” and “what changed since…?” now work in chat or by voice.

## 0.4.1 (2026-12-22)

- **System Intelligence.** The System view now has seven tabs: Overview with a health score, Processes, Thermal, Security, Crypto miners, History and Optimisation.
  - **Processes:** every process shows where its file is, who signed it, what it connects to and whether it starts automatically, with a plain-English explanation on request.
  - **Thermal:** explains why the Mac is hot or slow and which apps are responsible. Temperatures are never invented.
  - **Security:** checks for unusual processes, remote-access software and startup items, and shows the state of Gatekeeper, SIP, FileVault, the firewall and XProtect.
  - **Crypto miners:** every verdict comes with evidence and a confidence level. CPU use alone never counts as mining.
  - **History:** 30 days of performance history, plus an audit log of every action and investigation.
  - **Optimisation:** suggestions for apps to close, possible memory leaks and startup items. Every change asks first, and disabled startup items and quarantined files can be restored.
  - **In the background:** a light check runs every minute. You can ask JARVIS about all of this in chat or by voice.

## 0.4.0 (2026-12-21)

- **Development Centre.** A full development environment inside JARVIS (Feature Hub → Development Centre):
  - **Editor:** the Monaco editor with tabs, split view, a diff viewer and quick open.
  - **Language servers:** real ones for TypeScript, JavaScript and Python, plus Swift, C, C++, Rust, Go and Java when installed. They give completions, hover, go-to-definition, references, rename, quick fixes and live problems.
  - **Terminals and Git:** real terminals, and Git with branches, history, merges and a pre-commit review. Pushing always asks first.
  - **Debugging and tests:** a Node.js debugger with breakpoints, stepping and variables. A test runner shows parsed results and keeps a history.
  - **Project intelligence:** an architecture map and project insights, kept up to date incrementally.
  - **Claude Code:** the Claude Code you already have installed, with its own sign-in. It runs in read-only, approval or autonomous mode, and credential files are never shown to it.
  - **Engineering tasks:** the Architect plans, you approve, Claude Code implements, then checks, tests and a code review run, and you get a report.
  - **Performance panel:** shows what the Development Centre is running.

## 0.3.0 (2026-12-21)

- **TickR 4.0.** Holdings are filed under the exchange where they really trade, are priced the moment you add them, and keep a permanent change history. A rule-based trend engine covers short, medium and long term, stock analysis loads piece by piece, and a Data Health Centre labels every security.
- **Contacts Intelligence.** A personal CRM with birthdays, interactions and follow-ups, synced to your account.
- **Personal Command Centre.** Priorities with reasons, projects, messages and what changed (⌘J).
- **Cleaner header.** Standby, Voice and Nexus sit in the centre; status, shortcuts and Transparent Mode moved to the clock's status panel.
- **Update check.** JARVIS tells you when a new version is on the website (Settings → About).
- **JARVIS Voice Engine.** JARVIS has its own British voice, generated on the Mac (Kokoro-82M), with a macOS fallback. Fish Audio has been removed.

## Earlier work — JARVIS Voice Engine (included in 0.3.0)

- **JARVIS has its own voice.** The JARVIS Original Voice (British Cinematic AI) is generated on the Mac by the new JARVIS Voice Engine: Kokoro-82M on the existing ONNX runtime, an original blend of British voices, delivery profiles, pronunciation intelligence, caching and a macOS fallback.
- **Fish Audio removed.** Saved settings move to the JARVIS voice automatically, and the stored Fish Audio key is deleted from JARVIS.

## 0.2.0 (2026-11-29)

- **Account and sync.** Your JARVIS account connects the Mac app and the website. Memories, conversations, tasks, notes, projects, research, notifications and preferences sync, and the Mac keeps working offline.
- **Website.** JARVIS now runs in any modern browser on desktop and phone.
- **Shared keys.** API keys are entered once and shared, encrypted, with your account.
- **Projects and notifications.** There's a Projects tab and a notification list.
- **Subscriptions.** Settings → Account → Subscription shows your plan, your usage and Stripe billing.
- **Semantic memory.** JARVIS recalls by meaning, remembers past conversations, keeps temporary memories, and asks you to review sensitive details before saving them.
- **Gmail.** Priority email ranking.
- **Calendar.** Event editing, conflict warnings and a 7-day view.
- **Fixed:** memory extraction and summaries no longer fail silently. Groq had retired the old background model.

## 0.1.0

- First release: voice with the "Hey JARVIS" wake word, Groq and Fish Audio, long-term memory, tasks and notes, research with citations, Gmail, macOS and Google Calendar, Reminders, Mac control with approvals, the system monitor, the menu bar and a global shortcut.
