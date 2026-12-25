# Development log

What was built, what was checked and what is left. Newest first. Update it with every version.

## 0.16.0: Parallel execution

- **Audit first.** Missions with dependencies, a durable job engine, approvals, messages between agents and restart recovery existed. The engine ran one or two agents at a time, a waiting task held a place, and nothing recorded when a task really ran. Extended, no second orchestrator.
- **Checked:** 1,237 unit tests, 172 full-app tests, types, lint, and migration 0059 on a copy of a real database (no existing record changed). The AI is scripted and slow on purpose.
- **Tests that depended on the Mac:** the workforce suite failed below 15% battery because agents rest then, and the website suite ran out of time on a busy Mac (0.15.0 did the same in a side by side run). Both now allow for it.
- **Found and fixed while testing:** sentences that differed only in a figure were treated as repeats, which hid contradictions; agents were not told they can wait for an answer; table and file work was required to cite web pages; a mission paused during planning could start anyway; “Look only” devices could control missions.
- **Not checked:** long groups with a real AI provider. A small provider allowance will set the pace there.

## 0.15.0: Intelligence Centre

- **Audit first.** Agents, missions, goals, research, reports, approvals and JARVIS Evolution existed. They were extended and connected, not rebuilt. Missing: one place for them, five core agents, planning and pace of objectives, scored decisions, a research pipeline, operations reports and fixed rules for what systems send each other.
- **Checked:** 1,207 unit tests, 114 full-app tests, types, lint, and migration 0058 on a copy of a real database (408 tables, no existing record changed). The AI in the full-app tests is scripted.
- **Found and fixed while testing:** the resting rule was not handed to the agents, a cancel during the load check was ignored, and an objective's progress ignored finished milestones. Installing it on real data showed that agents added to an existing department never reached older installations; fixed.
- **Not checked:** long missions with a real AI provider.
- **Left:** File Intelligence as an agent reads the document library only (file tools are off limits to agents on purpose). On the website the Centre is look-only and needs the server deployed.

## 0.13.0: Autonomous Operations & Intelligence 2.0

### What the audit found

- Already working, so extended and not rebuilt: Knowledge Graph (merging, history, inferred links kept apart), memory (meaning search, versions, conflicts, expiry, review), Agent Workforce, File Intelligence, System Intelligence, Anomaly Detection, Cybersecurity Centre, Notion.
- Missing: a shared event layer, workflows with more than one action, a command palette, one timeline, a research workspace, checks of JARVIS itself, linting, package flaw checks.
- A real fault: every finished background job sent a notification, so routine jobs made up most of the list. Fixed.
- A real fault: an error while drawing any screen blanked the whole window. Fixed with a boundary around each main screen.

### Checklist

| Phase | State | Notes |
| --- | --- | --- |
| 1 Audit | Done | Above |
| 2 Command Centre | Done | Operations, ⌘K commands, Timeline |
| 3 Knowledge Graph | Extended | Research joins the graph. The rest existed |
| 4 Agent Workforce | Extended | Agents can read workflows, health and research. The rest existed |
| 5 Memory | Extended | Every result says why it was found. "Relevant here" panel |
| 6 File Intelligence | Extended | Search from ⌘K, folder suggestions in workflows. The rest existed |
| 7 Workflows | Done | Visual builder, engine, templates, history |
| 8 System Intelligence | Existed | Shown in Operations |
| 9 Cybersecurity | Extended | Package flaw checks for JARVIS and for npm projects |
| 10 Research | Done | Research Workspace |
| 11 Interface | Done for the new screens | Older screens were not redesigned |
| 12 Quality | Done | Lint, App Health, architecture map, recommendations |
| 13 Integration | Done | Event Hub with typed, validated events |
| 14 Validation | Done | Results below |

### Test results (0.13.0)

- Type checks (Mac, window) and lint: clean.
- Unit tests: 1,171 passed, 10 skipped, 1 failed in the final full run. The failure was a test that calls the live Anthropic service and got a network error. It passed twice when re-run. An earlier full run had one similar failure in a test that calls Google; it also passed on a later re-run.
- App tests: Operations 7/7, Security 7/7, website and phone 20/20.
- The wider app run had 113 passes and 4 failures. Each failing file was re-run alone: `workforce` 2/2, `tickr3` 7/7, `worldsim` and `worldsim2` 11/11.
- `worldsim` and `worldsim2` pass only with stored World Bank data (`WSIM_SNAPSHOT`, `WSIM_SNAPSHOT2`). Without it, the live download can take longer than the 90 second start-up limit of the test.
- Not run: `release.spec.ts`, because no 0.13.0 public installer was built, and `voice-engine.spec.ts`, because it needs a voice model folder.

### Test results (0.14.0)

- Unit tests and app tests: see the release commit. The one app test that failed in the wide run (`tickr-lab`, a scroll bar covering a tab) was fixed and passes.
- The Mac link's list of readable methods is tested against the full method list, and from a real browser against a real Mac app.
- The new package list readers were also run on ten well-known public projects.

### Outstanding

- The website shows Operations, Workflows, Timeline, App Health and Research look only (0.14.0). Commands and changes need the Mac app.
- Package checks read the folder you choose, not the folders inside it.
- `src/main/app.ts` still decides the start-up order. Handlers are in `src/main/handlers/`, what each service is given is in `src/main/wiring/`.
- Research and workflows are not synced through the account. The live server refuses a whole batch that contains a kind it does not know, so the server has to be updated before any app sends them.
- AI steps, "Suggest from text" and agent missions were tested with stand-ins, not with a live AI provider.
- The builder is made for a mouse and a wide window. Steps can be moved with arrow keys.
