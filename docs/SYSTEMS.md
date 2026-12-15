# The ten systems

JARVIS is organised as exactly ten primary systems. They are defined in `src/shared/systems.ts`, which is pure
code shared by the main process, the renderer and the server.

A system is a coordinated set of existing **branches** plus the **modules** the user opens. Each branch owns a
group of tools, the services behind them and a health check. Each module is a screen or capability.

This is a consolidation, not a rebuild: no branch, table, tool or identifier was removed or renamed.

```
                           ┌──────────── BRAIN ────────────┐
                           │ interprets · plans · routes    │
                           │ approves · synthesises · evals │
                           └───────────────┬───────────────┘
   MEMORY  VOICE  INTELLIGENCE  SPATIAL  AUTOMATION  SELF IMPROVEMENT  SCIENTIFIC  TOOLS  AGENT
     │                     shared by every system and every agent                     │
     └──────── one memory (memories + knowledge graph) · one tool registry ───────────┘
```

## Identifiers

Six systems keep their original branch id: `brain`, `memory`, `voice`, `intelligence`, `spatial` and
`automation`. The other four reuse the branch that already held their role:

| System | Branch id |
|---|---|
| SELF IMPROVEMENT | `evolution` |
| SCIENTIFIC | `science` |
| TOOLS | `integrations` |
| AGENT | `workforce` |

Because of this, the following needed no changes:
- Nexus node ids.
- Knowledge-graph branch references.
- Job-to-branch mapping.
- Workforce department branches.
- Saved settings.

## Old → new mapping

| Before (primary navigation) | Now | Opens |
|---|---|---|
| Brain | **BRAIN** → Reasoning and coordination, Conversation, Model routing | System screen with the coordination planner |
| Memory, Knowledge Universe, Second Brain, Timeline, Profile, Projects, Video Library | **MEMORY** modules | Memory Universe, Knowledge view, workspaces |
| Document Centre | **MEMORY** → Document Centre (also AUTOMATION → File organisation) | Document Centre |
| Voice | **VOICE** → Voice assistant, Voice conversation; iMessage and Cellular calling (listed as *not built*) | Voice settings |
| Intelligence / Web Intelligence | **INTELLIGENCE** → Research | Web Intelligence |
| Strategic Intelligence | **INTELLIGENCE** → Research | Strategy |
| Financial Intelligence (TickR, portfolio, paper trading, journal) | **INTELLIGENCE** → Financial | Finance |
| Hockey Intelligence | **INTELLIGENCE** → Sports | Hockey Centre |
| Sonic Intelligence | **INTELLIGENCE** → Creative (its own workspace) | Sonic Intelligence |
| Video Creation Centre, Tools (creation environment, renamed **Creative Studio**), Archive Centre | **INTELLIGENCE** → Creative | Existing views |
| Learning Mode (Chess Academy, Stockfish, visual lessons) | **INTELLIGENCE** → Learning | Learning |
| Looksmaxxing Intelligence | **INTELLIGENCE** → Personal development | Looks |
| Spatial (camera) | **SPATIAL** → Camera Intelligence | Vision panel (permission-gated as before) |
| 3D Design Studio | **SPATIAL** → 3D Room and House Planning | Creative Studio → 3D |
| Automation (jobs, workflows, tasks, automations) | **AUTOMATION** modules | Jobs workspace, deck tabs |
| Performance Intelligence | **SELF IMPROVEMENT** → You | Performance |
| Self-Improvement / Evolution Centre, System Intelligence | **SELF IMPROVEMENT** → JARVIS | Evolution Centre, system health |
| Scientific Intelligence | **SCIENTIFIC** | Science |
| Integrations (Gmail, Calendar, Notion, Canva, browser, files, Mac) and AI providers | **TOOLS** → Tool registry, Plugins, Providers, Mac integrations | System screen with the registry, Settings |
| Agent Workforce | **AGENT** → Agent Workforce | Workforce |
| Software Engineering Intelligence | **AGENT** → Software Engineering | Engineering |

Every branch belongs to exactly one system, and every tool group belongs to a branch. Both are asserted in
`tests/unit/systems.test.ts`.

## How the systems work together

- **BRAIN** (`src/main/brain/coordinator.ts`, RPC `brain.plan`) answers six questions for a request:
  - which systems take part, and which branches and tools;
  - whether an AGENT mission fits;
  - whether AUTOMATION can repeat it;
  - which tools need approval;
  - how SELF IMPROVEMENT will evaluate the result.

  It uses the same router and tool registry as the conversation, and every turn's log now records the systems
  it used (`systems=…`).
- **MEMORY:** the one memory store and knowledge graph. Other systems reach it through the memory and
  knowledge tools; agents use workforce memory scopes with department access.
- **TOOLS:** the one registry (`src/main/tools`). Every system and agent executes through it, with central risk
  tiers and permissions. Keys stay in the Keychain-backed vault.
- **AGENT:** departments and agents (including Sonic's) use the shared BRAIN providers, MEMORY and TOOLS.
  There are no separate brains.
- **System state:** each system's state is aggregated from its branches' real health checks
  (`summarizeSystems`, RPC `systems.list`).

## UI

- **Home:** the Systems panel lists the ten systems, each expandable to its modules. The expanded state is
  remembered.
- **System screens:** each system has a dedicated screen (`centerView: 'hub'`) with:
  - overview and responsibilities;
  - live status and connections;
  - modules, grouped inside INTELLIGENCE and SELF IMPROVEMENT;
  - recent activity across its branches;
  - for BRAIN, the coordination planner; for TOOLS, the tool registry.

  The Systems panel stays visible on the left.
- **Nexus:** BRAIN at the core with the nine other systems around it. Node states, labels, jobs and packets
  are aggregated per system, and a node's panel lists its modules.
- **System health** (formerly the Branches workspace): the branches grouped under their systems, with the
  same detail tabs.
- **Unchanged:** the orb, standby, the Intel Centre, operating modes and the design language.

## Data

**No database migration was needed.** The restructure is a registry and navigation layer over existing
records.

Untouched:
- user settings;
- integrations and account sync;
- paper-trading history;
- generated media;
- research, projects and hockey/Sonic data.

To undo it, revert the merge; there is no data to roll back.

## Not built (listed, not faked)

- **VOICE → iMessage:** JARVIS has no Messages integration. Reading needs Full Disk Access; sending needs
  Apple Events, approved per message.
- **VOICE → Cellular calling:** there is no calling integration. Calls would go through iPhone Continuity
  with your confirmation.
