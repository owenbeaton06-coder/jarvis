# Parallel execution

Several agents work at the same time on a list of objectives. One scheduler decides what may run; one report comes out.

Screen: **Intelligence Centre → Tasks**. Chat: “do these at the same time: …” (tool `parallel_tasks`). Schedules, workflows and the intelligence bus: a numbered list becomes a group.

## How it fits together

There is no second orchestrator. The parts that existed were extended:

| Part | File | Job |
| --- | --- | --- |
| Rules | `src/shared/parallel.ts` | Pure functions: split objectives, choose an agent, build the graph, order, measure overlap, prepare the report |
| Service | `src/main/workforce/service.ts` | Creates groups, starts eligible tasks, hands over, pauses, retries, verifies, combines |
| Scheduler | `src/main/jobs/engine.ts` | The existing job engine, with an agents lane, an `admit` check and an order |
| Governor | `src/main/workforce/governor.ts` | How many agents and AI requests may run now |
| Table work | `src/main/workforce/crunch.ts`, `crunchPool.ts` | Exact figures in up to three worker threads |
| Dashboard data | `src/main/workforce/parallel.ts` | Reads the records; changes nothing |
| Screen | `src/renderer/src/centre/Work.tsx`, `centre/parallel/` | Composer, tasks, graph, timeline, resources, log, report |

A **task group** is a workforce mission with `shape: 'group'` whose plan is your list. Everything missions had (approvals, budgets, memory, evidence checks, reviews) applies to it.

## Rules

- **Objectives.** One per line, a numbered or bulleted list, or separated by `;`. `(after 1, 2)` at the end of a line makes it wait. At most 20 objectives and 40 tasks.
- **Dependencies.** A task starts only when everything it needs is completed or skipped. Circles are refused. If a needed task fails or is cancelled, what depends on it does not start; the rest of the group goes on and the report says what is missing.
- **Order.** Priority, then deadline, then how much waits for the task. Waiting raises a task, one level every ten minutes and two at most, so nothing waits for ever.
- **Never together.** Objectives with the same word in “Never together with” do not run at the same time.
- **Waiting costs nothing.** A task that may not start yet stays in the queue. It takes no place and uses up no try.
- **One run per task.** Only the job that queued a task may run it, and a second run waits until the first has stopped.
- **Agents’ rights.** Agents read and draft. Anything that sends, spends, deletes or changes settings becomes an approval. A delegated task never gets more rights than the agent that asked.
- **Separate contexts.** An agent sees its own objective, the results it depends on and the message board of its own group. Other groups are not visible to it.

## Agents working together

`workforce_share_finding` and `workforce_message` reach agents that are running, between two of their steps. `workforce_delegate` with `wait: true` asks another agent: the asking task gives up its place and continues with the answer. `workforce_blocked` passes the task to another agent, or to you.

## Limits

| Setting | Default | Range |
| --- | --- | --- |
| Agents at once | 5 | 1–10 |
| AI requests at once | 5 | 1–10 |
| Follow the load | on | |

With “Follow the load”:

- Agents: halved while the processor or memory is under heavy pressure, raised one at a time when it is calm. Measured at most every 5 seconds.
- AI requests: halved when the provider answers “too many requests”. New requests wait 15, 30, then 60 seconds, and the step is tried again without losing the agent’s work.
- Ordinary tasks rest on a very busy Mac or a low battery, ten minutes at most. Priority 1 and 2 do not.

All agents share the connection to your AI provider. More agents do not mean more AI models. With a small provider allowance (Groq’s free tier, for example) the provider sets the pace, and the screen says so.

## Failures

1. A failed run is tried again after a pause.
2. When its tries are used up, one other agent gets the task.
3. After that it counts as failed. You can try again, also after the group has finished; the report is then written again.

A refused key pauses the group and uses up no tries.

## After a restart

Finished tasks keep their results. A task that was running starts over once, from its saved objective and inputs. An approved action that was cut off is **not** repeated: it is marked “may have happened”, for you to check.

## The report

Sentences several agents wrote are used once; sentences with different figures are never treated as equal. Contradictions are listed for the writer and shown under the report. Figures in the report that are in no result send it back once; what remains is shown as a warning. Every original result stays one click away.

## Stored

Migration 0059, additions only. `wf_runs` has one row per execution (start, end, outcome, wait, AI requests); `wf_attachments` holds the tables you add. “Up to 5 at the same time” is computed from the start and end times in `wf_runs`, not from the plan.

## Tests

`tests/unit/parallel.test.ts` runs the real job engine on a real temporary database; `tests/e2e/parallel.spec.ts` uses the real app. The AI is scripted and slow on purpose.

| Demonstration | Checked by |
| --- | --- |
| Five tasks at once | Overlap from recorded times is 5, and open AI requests reach 5. Compared with the same five one by one |
| Dependencies | Start of the dependent task is after the end of both others |
| Delegation | The asking agent’s second run contains the answer |
| Cancel | One cancelled, one paused, the third finishes |
| Restart | The database is copied in the middle of the work; every task completes exactly once |
| Limits | Never more than 2 with a limit of 2; AI limit separate from the agent limit |
| Retries | Two failed tries, another agent, success; the other task fails without harming the group |
| Synthesis | Contradiction listed, invented figure corrected, links to the results |

## Not covered

- Long groups with a real AI provider were not part of the tests.
- Agents do not change files or run commands side by side. They draft; you approve.
- On other devices the dashboard is look-only.
