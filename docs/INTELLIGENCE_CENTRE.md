# Intelligence Centre

One place to see and steer what JARVIS does by itself: agents, missions, long-term objectives, decisions, research, reports and JARVIS's own improvement. Code: `src/main/centre`, `src/shared/centre`, `src/renderer/src/centre`. Open it from All Features, with ⌘K “open intelligence centre”, or by asking JARVIS.

## What it builds on

It adds no second agent system, goal list, research tool or approval queue. It connects the ones that exist.

| Section | Uses | Adds |
| --- | --- | --- |
| Overview | App Health, Timeline, jobs, approvals | Everything that needs the user in one list, with the answer buttons |
| Agents | Agent Workforce | The Core Intelligence department (5 agents), the ten core roles, a map of real messages |
| Tasks | Missions and their task graph | One queue over all missions, why a task is blocked, the chain that decides when it ends |
| Objectives | Goals in Performance Intelligence | Planning with AI, an agent per milestone, “finished when”, pace, proposals, a log |
| Strategy | Goals, Strategic Intelligence | Scored options with ranges and risks, decision history, how to spend the hours available |
| Improvement | JARVIS Evolution | Measurements over 30 days and proposals with evidence, benefit, difficulty and risks |
| Research | Deep research, Research Workspace | A pipeline: question, sources, findings, conflicts, conclusion, memory |
| History | Timeline | Daily and weekly reports, saved as text or table |
| Diagnostics | App Health, Workforce settings | The intelligence bus, limits and settings |

## Parts

| File | What it does |
| --- | --- |
| `shared/centre/roster.ts` | The ten core roles and the agent that fills each |
| `shared/centre/bus.ts` | Which system may send what to whom. A pair that is not listed is refused |
| `shared/centre/decide.ts` | Scores after risk, best and worst case, whether the answer changes when priorities change |
| `shared/centre/graph.ts` | Layers and the critical chain of any task graph |
| `shared/centre/objective.ts` | Pace, proposals, reading an AI plan, a plan without AI |
| `shared/centre/improve.ts` | Which measurements become a proposal |
| `shared/centre/findings.ts` | Findings that disagree, the source behind a passage |
| `main/centre/service.ts` | Connects the parts. Every `ic.*` request is validated with zod here |
| `main/centre/{bus,objectives,decisions,pipeline,measure}.ts` | The saved state of each part |
| `main/tools/centre.ts` | `centre_status` (read) and `centre_change` (always asks) for the chat |

## Data

Migration 0058 only adds tables: `ic_kv`, `ic_objectives`, `ic_assign`, `ic_links`, `ic_log`, `ic_decisions`, `ic_bus`, `ic_pipeline`, `ic_reports`. No existing table changes. Milestones, tasks and deadlines stay in the goal tables.

## Safety rules

- **The user finishes things.** Agents can finish their mission; only the user marks a milestone or objective as finished.
- **Prepared, not started.** With “Let JARVIS prepare the next steps” on, a mission is made for the next milestone and waits for approval.
- **Agents keep their limits.** Each agent has a list of tools and a permission level. File tools are off limits to all agents; File Intelligence reads the document library only. Actions that change something go to the approval queue.
- **JARVIS does not change itself.** A proposal needs approval, and a code change needs a second one before it is used.
- **The bus is a fixed table.** Finance and personal messages go only to systems cleared for them. 60 messages an hour per sender and topic. Refusals are recorded.
- **No doubles.** The same objective cannot run as two missions, and a bus message is delivered once.
- **Limits.** 2 agents at once and 20 minutes per mission step by default, 12 minutes per research. Retries stop.
- **Resting.** When the processor is above 90% or the battery below 15%, background agents wait two minutes, at most five times. Urgent missions do not wait.
- **After a restart** missions and research continue from the last saved step.
- **AI scores are estimates** and are shown as such. Without scores there is no recommendation.
- **Findings** quote words that are really in the text, and count only once the user accepts them. A finding without a source is marked.

## Background work

No constant polling: the Centre reacts to the Event Hub and to changes. A daily job at 7:30 writes yesterday's report, on Mondays also last week's, and checks the pace of objectives.

## Tests

- `tests/unit/centre.test.ts`: rules with known answers, then the real services on a throwaway database.
- `tests/unit/workforce.test.ts`: resting, and a cancel while the load is measured.
- `tests/e2e/centre.spec.ts`: the real app with a scripted AI provider.
