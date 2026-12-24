# Operations

Events, workflows, the timeline, commands, the Research Workspace and App Health. Code: `src/main/ops`, `src/shared/ops`, `src/renderer/src/ops`, `src/renderer/src/research`.

## How it fits together

Modules keep writing their own records and do not know this layer exists. It reads those records.

| Part | File | What it does |
| --- | --- | --- |
| Event Hub | `main/ops/hub.ts` | Looks at each module's table for new rows, turns them into typed events, stores them and tells subscribers |
| Event kinds | `shared/ops/events.ts` | 23 kinds of event with their fields. Every event is validated before it is stored |
| Workflow rules | `shared/ops/flow.ts` | Step types, conditions, values, checks on a drawing, which steps come next, templates. No side effects |
| Workflow engine | `main/ops/flows.ts` | Runs workflows. Every step is saved before and after it runs |
| Timeline | `main/ops/timeline.ts` | One query per module table. Copies nothing |
| Command desk | `main/ops/desk.ts`, `shared/ops/intent.ts` | Search, typed commands, what is relevant to a screen |
| Research | `main/ops/research.ts`, `shared/ops/research.ts` | Research projects and the rules for weighing evidence |
| App Health | `main/ops/health.ts` | Checks, request timings, package flaws, recommendations |
| Architecture map | `scripts/arch.mjs`, `shared/ops/arch.ts` | Reads the source while JARVIS is built. Imported as `virtual:arch` |
| Service | `main/ops/service.ts` | Connects the parts to JARVIS. All `ops.*` and `res.*` requests are validated with zod here |

### Adding an event

1. Add the kind and its fields to `EVENTS`.
2. Add a source to `SOURCES` in `hub.ts`: a query that returns new rows after a mark.

The module that owns the table does not change. The first look at a new source only sets the mark, so old records are never replayed.

### Adding something to the timeline

Add an entry to `F` in `timeline.ts` with a query that returns `at, id, title, detail, ok, pid`. `tests/unit/ops.test.ts` fails if a query cannot be read.

## Safety rules

- **Workflows ask.** A step that uses a tool runs by itself only if the tool is read-only and set to automatic. Everything else stops and asks, each time, with the exact input. Tools that control the computer, the browser or the camera are not available to workflows at all.
- **Tests do nothing.** A test run says what each step would do. It does not save, send, spend AI credit or ask.
- **Loops stop.** A workflow started by its own result can go three levels deep. More than 20 runs in 10 minutes switches it off. AI steps are limited to 40 a day.
- **After a crash**, steps that are safe to repeat continue. A step that may already have happened is marked failed instead of being done twice.
- **Nothing runs while JARVIS is locked** or while automations are paused.
- **Commands that change something** show what they will do and wait for a yes. The yes works once and expires after 10 minutes.
- **History has no secrets.** A command that looks like it holds a password, key or personal detail is not kept.
- **Evidence.** A finding counts only if it is accepted and names a source. Several findings from one website count once. AI suggestions must quote words that are really in the text, and count for nothing until accepted.
- **Request timings** keep the request's name, time and error text (keys, addresses and home folder removed), never what was sent.

## What leaves this Mac

| When | Where | What |
| --- | --- | --- |
| Weekly, if public security lists are on, or with “Check packages” | osv.dev | Names and versions of JARVIS's own public packages |
| “Choose a project” in App Health | osv.dev | Names and versions of that project's public npm packages |
| Adding a source by DOI | crossref.org | The DOI |
| “Suggest from text”, “Ask the AI” steps | Your AI provider | The text you give |

## Database (migration 0057)

`ops_events`, `ops_marks`, `ops_made`, `ops_flows`, `ops_flow_versions`, `ops_runs`, `ops_steps`, `ops_commands`, `ops_methods`, `ops_faults`, `ops_vulns`, `ops_kv`, `res_projects`, `res_questions`, `res_hypotheses`, `res_sources`, `res_findings`, `res_links`, `res_notes`, `res_log`. It only adds tables. Events and finished runs are kept for 90 days, timings for 30.

## Shortcuts

⌘K opens search and commands, ⇧⌘K opens All Features, ⌘J opens the Command Centre. On the website ⌘K opens All Features, because commands need the Mac app.
