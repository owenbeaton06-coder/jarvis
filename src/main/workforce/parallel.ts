// What the live task dashboard shows, read from the saved records. Nothing here changes anything.
import type { ParallelTask, ParallelView, TaskLog } from '@shared/parallel'
import { parallelism } from '@shared/parallel'
import { FINISHED_TASK, JARVIS, progressOf, type Mission, type WfTask } from '@shared/workforce'
import { SYNTHESIS_KEY } from './planner'
import type { WorkforceService } from './service'

const DAY = 86_400_000
const LIVE = ['planning', 'awaiting_approval', 'running', 'paused', 'verifying'] as const
function row(wf: WorkforceService, t: WfTask, m: Mission, all: WfTask[]): ParallelTask {
  const by = new Map(all.map((x) => [x.key, x])), needs = t.dependsOn.map((k) => by.get(k)).filter((x): x is WfTask => !!x)
  const open = needs.filter((x) => x.status !== 'completed' && x.status !== 'skipped')
  const waitsFor = FINISHED_TASK.includes(t.status) ? null
    : m.status === 'paused' ? `The mission is paused: ${m.pausedReason ?? 'by you'}`
      : m.status === 'awaiting_approval' || t.status === 'awaiting_approval' ? 'Waits for your approval'
        : t.held ? t.stage : t.status === 'queued' ? (wf.waitReason(t.id) ?? (t.stage === 'Queued' ? 'Starts next' : t.stage))
          : t.status === 'pending' && open.length ? `Waits for “${open[0].title}”${open.length > 1 ? ` and ${open.length - 1} more` : ''}` : null
  return { id: t.id, key: t.key, missionId: m.id, mission: m.title, title: t.title, agentId: t.agentId, agent: wf.store.nameOf(t.agentId), status: t.status, held: t.held, stage: t.stage, priority: t.priority, deadline: t.deadline, attempts: t.attempts, maxAttempts: t.maxAttempts, error: t.error, needs: needs.map((x) => x.id), waitsFor, startedAt: t.startedAt, completedAt: t.completedAt, final: t.key === SYNTHESIS_KEY, delegated: !!t.parentId }
}
const span = (r: { startedAt: string; endedAt: string | null }, now: number) => ({ start: Date.parse(r.startedAt), end: r.endedAt ? Date.parse(r.endedAt) : now })

export async function parallelView(wf: WorkforceService, processes?: () => Promise<ParallelView['processes']>): Promise<ParallelView> {
  await wf.governor.refresh()
  const s = wf.settings(), g = wf.governor.state(), now = Date.now(), since = new Date(now - DAY).toISOString()
  // Everything unfinished, and what ended in the last day.
  const missions = wf.store.missions({ limit: 60 }).filter((m) => (LIVE as readonly string[]).includes(m.status) || (m.completedAt ?? m.updatedAt) >= since).slice(0, 30)
  const tasks: ParallelTask[] = [], groups: ParallelView['groups'] = [], title = new Map<string, string>()
  const runs = wf.store.runs({ since, limit: 400 })
  for (const m of missions) {
    const all = wf.store.tasks(m.id)
    for (const t of all) { tasks.push(row(wf, t, m, all)); title.set(t.id, t.title) }
    const mine = wf.store.runs({ missionId: m.id, limit: 300 })
    groups.push({ id: m.id, title: m.title, status: m.status, shape: m.shape, pausedReason: m.pausedReason, progress: progressOf(all), done: all.filter((t) => t.status === 'completed').length, total: all.length, parallel: parallelism(mine.map((r) => span(r, now))), createdAt: m.createdAt, result: !!m.result })
  }
  const who = new Map<string, ParallelView['agents'][number]>()
  for (const t of tasks) {
    if (!t.agentId || t.agentId === JARVIS) continue
    const a = who.get(t.agentId) ?? { id: t.agentId, name: t.agent, running: 0, queued: 0, done: 0 }
    if (t.status === 'running' || t.status === 'review') a.running++
    else if (t.status === 'completed') a.done++
    else if (!FINISHED_TASK.includes(t.status)) a.queued++
    who.set(t.agentId, a)
  }
  const running = tasks.filter((t) => t.status === 'running' || t.status === 'review').length
  return {
    at: new Date(now).toISOString(),
    engine: { ...g, max: s.maxConcurrentAgents, modelMax: s.maxModelRequests, adaptive: s.adaptive, running, queued: tasks.filter((t) => t.status === 'queued').length },
    tasks, groups,
    agents: [...who.values()].sort((a, b) => b.running - a.running || b.queued - a.queued || b.done - a.done),
    runs: runs.filter((r) => title.has(r.taskId)).map((r) => ({ id: r.id, taskId: r.taskId, title: title.get(r.taskId)!, agent: wf.store.nameOf(r.agentId), startedAt: r.startedAt, endedAt: r.endedAt, outcome: r.outcome, missionId: r.missionId })),
    measured: { ...parallelism(runs.map((r) => span(r, now))), runs: runs.length },
    processes: processes ? await processes().catch(() => []) : []
  }
}

export function taskLog(wf: WorkforceService, id: string, jobEvents: (jobId: string) => { at: string; message: string }[]): TaskLog {
  const t = wf.store.task(id)
  if (!t) throw new Error('This task no longer exists.')
  const m = wf.store.mission(t.missionId)!
  const name = (x: string) => (x === 'user' ? 'You' : x === 'mission' ? 'Everyone' : wf.store.nameOf(x))
  return {
    task: { ...row(wf, t, m, wf.store.tasks(m.id)), objective: t.objective, result: t.result, attachment: wf.store.attachment(id)?.name ?? null },
    runs: wf.store.runs({ taskId: id, limit: 50 }).map((r) => ({ ...r, agent: wf.store.nameOf(r.agentId) })),
    messages: wf.store.messages({ missionId: m.id, limit: 300 }).filter((x) => x.taskId === id).slice(0, 60).map((x) => ({ at: x.createdAt, from: name(x.sender), to: name(x.recipient), type: x.type, subject: x.subject, body: x.body.slice(0, 1200) })),
    calls: wf.store.calls(id),
    job: t.jobId ? jobEvents(t.jobId) : []
  }
}
