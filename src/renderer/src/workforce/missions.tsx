// Mission Control (create, inspect and steer missions; the live task graph; approvals; the deliverable),
// Collaboration (the structured message feed), Performance (measured history and how scores are
// calculated) and Settings (limits, models, prices, background missions). Read from wf.* only.
import { useMemo, useState } from 'react'
import { CheckCircle2, CircleSlash, Pause, Play, Plus, RefreshCw, RotateCcw, ShieldAlert, ShieldCheck, SkipForward, Trash2, X } from 'lucide-react'
import type { ApprovalView, MessageType, MissionView, ModelTier, TaskView, WfSchedule, WorkforceSettings } from '@shared/workforce'
import { MESSAGE_TYPES } from '@shared/workforce'
import { describeRule } from '@shared/jobs'
import { call } from '../lib/rpc'
import { LineChart, SERIES } from '../finance/charts'
import { Btn, Card, Empty, Stat, day, pct, secs, useAct, useLive, when } from '../sii/ui'
import { Chip, LevelChip, MissionStatus, STATE_COLOR, StateDot } from './AgentWorkforce'

const TASK_COLOR: Record<string, string> = { pending: 'rgba(170,200,230,0.35)', queued: '#8fb4d9', running: '#5fe3ff', review: '#7cf3d0', awaiting_approval: '#ff9f43', completed: '#4dffb8', failed: '#ff5470', cancelled: 'rgba(170,200,230,0.25)', skipped: 'rgba(170,200,230,0.25)' }

// ================================================================ MISSION CONTROL
export function MissionControl({ focus, setFocus, openAgent }: { focus: string | null; setFocus: (id: string | null) => void; openAgent: (id: string) => void }) {
  const list = useLive(() => call('wf.missions'), [], ['workforce'])
  const [composing, setComposing] = useState(false)
  const current = composing ? null : (focus ?? list.data?.[0]?.id ?? null)
  return (
    <div className="grid gap-3 xl:grid-cols-[300px_1fr]" data-testid="wf-missions">
      <div className="space-y-1.5">
        <Btn primary onClick={() => setComposing(true)} testid="wf-new-mission">
          <Plus size={11} /> New mission
        </Btn>
        {(list.data ?? []).map((m) => (
          <button key={m.id} onClick={() => (setFocus(m.id), setComposing(false))} className={`block w-full rounded-sm border px-2.5 py-2 text-left ${current === m.id ? 'border-[rgba(var(--accent-rgb),0.4)] bg-accent-soft' : 'border-white/[0.06] hover:bg-white/[0.03]'}`} data-testid={`wf-mission-${m.id}`}>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{m.title}</span>
              <MissionStatus s={m.status} />
            </div>
            <div className="mt-1 h-1 rounded-sm bg-white/[0.05]">
              <div className="h-1 rounded-sm bg-accent" style={{ width: `${m.progress * 100}%` }} />
            </div>
            <div className="mt-0.5 text-[10.5px] text-faint">
              {Math.round(m.progress * 100)}% · {m.origin === 'user' ? 'you' : m.origin} · {when(m.createdAt)}
            </div>
          </button>
        ))}
        {list.data && !list.data.length && !composing && <Empty>No missions yet.</Empty>}
      </div>
      {composing || !current ? <Composer onCreated={(id) => (setComposing(false), setFocus(id))} onCancel={list.data?.length ? () => setComposing(false) : undefined} /> : <MissionDetail id={current} openAgent={openAgent} />}
    </div>
  )
}

function Composer({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel?: () => void }) {
  const s = useLive(() => call('wf.settings'), [], ['workforce'])
  const [objective, setObjective] = useState('')
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState(3)
  const [budget, setBudget] = useState<number | ''>('')
  const [act, busy] = useAct()
  return (
    <Card title="New mission" testid="wf-composer">
      <p className="mb-2 text-[12px] text-muted">Describe the objective in your own words. JARVIS plans it into tasks for its departments and agents, runs independent work in parallel, verifies the results and combines them. Anything consequential waits for your approval.</p>
      <textarea className="hud-input h-28 w-full text-[13px]" placeholder="e.g. Research the AI coding-assistant market, identify an underserved opportunity, and draft a one-page business plan." value={objective} onChange={(e) => setObjective(e.target.value)} aria-label="Mission objective" />
      <div className="mt-2 grid gap-2 text-[12px] md:grid-cols-3">
        <label className="space-y-1">
          <span className="text-muted">Title (optional)</span>
          <input className="hud-input w-full" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-muted">Priority</span>
          <select className="hud-input w-full" value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((p) => (
              <option key={p} value={p}>
                {p === 1 ? '1 — highest' : p === 5 ? '5 — lowest' : p}
                {p <= 2 ? ' (results peer-reviewed)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-muted">Token budget</span>
          <input className="hud-input w-full" type="number" min={10000} step={10000} placeholder={String(s.data?.defaultMissionTokens ?? '')} value={budget} onChange={(e) => setBudget(e.target.value ? Number(e.target.value) : '')} />
        </label>
      </div>
      <div className="mt-2 flex gap-2">
        <Btn primary busy={busy === 'go'} disabled={objective.trim().length < 8 || !s.data?.enabled} onClick={() => void act('go', async () => onCreated((await call('wf.createMission', { objective, title: title || undefined, priority, budgetTokens: budget || undefined })).id), 'Mission created — JARVIS is planning it')} testid="wf-start-mission">
          Start mission
        </Btn>
        {onCancel && <Btn onClick={onCancel}>Cancel</Btn>}
      </div>
      {s.data && !s.data.enabled && <p className="mt-2 text-[11.5px] text-amber">Agent Workforce is switched off in its settings.</p>}
    </Card>
  )
}

function MissionDetail({ id, openAgent }: { id: string; openAgent: (id: string) => void }) {
  const v = useLive(() => call('wf.mission', id), [id], ['workforce'])
  const [task, setTask] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [act, busy] = useAct()
  if (v.error) return <Empty>{v.error}</Empty>
  if (!v.data) return null
  const d: MissionView = v.data
  const m = d.mission
  const ctl = (a: 'pause' | 'resume' | 'cancel' | 'retry' | 'approve', ok: string) => void act(a, () => call('wf.missionControl', id, a), ok)
  const open = ['planning', 'running', 'verifying', 'paused', 'awaiting_approval'].includes(m.status)
  const pending = d.approvals.filter((a) => a.status === 'pending')
  const blocked = d.tasks.filter((t) => t.blocked)
  const sel = d.tasks.find((t) => t.id === task) ?? null
  const used = m.usedInput + m.usedOutput
  return (
    <div className="space-y-3" data-testid="wf-mission-detail">
      <Card
        title="Mission"
        right={
          <>
            {m.status === 'awaiting_approval' && (
              <Btn small primary busy={busy === 'approve'} onClick={() => ctl('approve', 'Mission approved')}>
                <ShieldCheck size={11} /> Approve mission
              </Btn>
            )}
            {(m.status === 'running' || m.status === 'planning') && (
              <Btn small busy={busy === 'pause'} onClick={() => ctl('pause', 'Paused')} testid="wf-pause">
                <Pause size={11} /> Pause
              </Btn>
            )}
            {m.status === 'paused' && (
              <Btn small primary busy={busy === 'resume'} onClick={() => ctl('resume', 'Resumed')} testid="wf-resume">
                <Play size={11} /> Resume
              </Btn>
            )}
            {m.status === 'failed' && (
              <Btn small primary busy={busy === 'retry'} onClick={() => ctl('retry', 'Retrying failed tasks')}>
                <RotateCcw size={11} /> Retry
              </Btn>
            )}
            {open && (
              <Btn small danger busy={busy === 'cancel'} onClick={() => ctl('cancel', 'Mission cancelled')} testid="wf-cancel">
                <CircleSlash size={11} /> Cancel
              </Btn>
            )}
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] text-ink" data-testid="wf-mission-title">
            {m.title}
          </span>
          <MissionStatus s={m.status} />
          <Chip>{m.origin === 'user' ? 'from you' : m.origin === 'schedule' ? 'scheduled' : m.origin === 'event' ? 'event' : 'JARVIS'}</Chip>
          {m.plan.source && <Chip tone={m.plan.source === 'ai' ? 'ai' : undefined}>{m.plan.source === 'ai' ? 'AI plan' : 'rule-based plan'}</Chip>}
        </div>
        <p className="mt-1 text-[12.5px] whitespace-pre-wrap text-ink/85">{m.objective}</p>
        <div className="mt-2.5 flex items-center gap-2">
          <div className="h-1.5 flex-1 rounded-sm bg-white/[0.05]" role="progressbar" aria-valuenow={Math.round(d.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Tasks finished">
            <div className="h-1.5 rounded-sm bg-accent transition-all" style={{ width: `${d.progress * 100}%` }} />
          </div>
          <span className="text-[11px] text-muted" data-testid="wf-progress">
            {Math.round(d.progress * 100)}% of tasks finished
          </span>
        </div>
        <div className="mt-1 text-[11.5px] text-accent" data-testid="wf-stage">
          {d.stage}
        </div>
        {m.pausedReason && m.status === 'paused' && <div className="mt-1 text-[11.5px] text-amber">Paused: {m.pausedReason}</div>}
        {m.error && <div className="mt-1 text-[11.5px] text-crimson">{m.error}</div>}
        <div className="mt-2.5 grid grid-cols-2 gap-2 md:grid-cols-4">
          <Stat label="Departments" value={<span className="text-[12px]">{d.departments.map((x) => x.name.replace(' Intelligence', '')).join(', ') || '—'}</span>} />
          <Stat label="Agents" value={d.agents.length} sub={<span className="text-[10.5px]">{d.agents.map((a) => a.name.replace(' Agent', '')).join(', ')}</span>} />
          <Stat label="Tokens" value={`${Math.round((used / m.budgetTokens) * 100)}%`} sub={`${used.toLocaleString()} of ${m.budgetTokens.toLocaleString()}`} tone={used >= m.budgetTokens ? 'bad' : undefined} />
          <Stat label="Cost" value={m.usdKnown && used ? `$${m.usedUsd.toFixed(3)}` : used ? '—' : '$0'} sub={!m.usdKnown ? 'a model without a price was used (Settings)' : m.budgetUsd ? `limit $${m.budgetUsd}` : 'no cost limit'} />
        </div>
        <MissionEdit id={id} m={m} />
      </Card>
      {pending.length > 0 && (
        <Card title={`Approval requests (${pending.length})`} testid="wf-mission-approvals">
          {pending.map((a) => (
            <ApprovalCard key={a.id} a={{ ...a, agentName: d.agents.find((x) => x.id === a.agentId)?.name ?? a.agentId, missionTitle: m.title, toolDescription: '' }} />
          ))}
        </Card>
      )}
      <Card title="Task graph" right={<span className="text-[10.5px] text-faint">{blocked.length ? `${blocked.length} blocked · ` : ''}click a task to inspect it</span>}>
        <TaskGraph tasks={d.tasks} selected={task} onSelect={setTask} />
        {open && (
          <div className="mt-2">
            {adding ? <AddTask missionId={id} tasks={d.tasks} onDone={() => setAdding(false)} /> : <Btn small onClick={() => setAdding(true)}>
                <Plus size={11} /> Add a task
              </Btn>}
          </div>
        )}
      </Card>
      {sel && <TaskInspector t={sel} openAgent={openAgent} onClose={() => setTask(null)} missionOpen={open} />}
      {m.result && (
        <Card title="Final deliverable" right={m.verification && <Chip tone={m.verification.passed ? 'ok' : m.verification.passed === false ? 'bad' : undefined}>{m.verification.passed === null ? 'not machine-verifiable' : m.verification.passed ? 'verified' : 'checks failed'}</Chip>} testid="wf-deliverable">
          <div className="text-[12.5px] whitespace-pre-wrap text-ink/90">{m.result}</div>
          {m.verification && (
            <details className="mt-2 text-[11.5px] text-muted">
              <summary className="cursor-pointer">Verification: {m.verification.method}</summary>
              {m.verification.checks.map((c, i) => (
                <div key={i}>
                  {c.passed === null ? '○' : c.passed ? '✓' : '✗'} {c.name} — {c.detail}
                </div>
              ))}
            </details>
          )}
        </Card>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Mission log">
          <div className="max-h-80 space-y-1 overflow-y-auto scroll-thin">
            {d.messages.map((x) => (
              <MessageRow key={x.id} m={x} compact />
            ))}
          </div>
        </Card>
        <Card title="Model usage">
          {d.usage.length ? (
            <table className="w-full text-[11.5px]">
              <thead className="text-faint">
                <tr>
                  <th className="text-left font-normal">Model</th>
                  <th className="text-left font-normal">Use</th>
                  <th className="text-right font-normal">Calls</th>
                  <th className="text-right font-normal">Tokens</th>
                  <th className="text-right font-normal">Cost</th>
                </tr>
              </thead>
              <tbody>
                {d.usage.map((u, i) => (
                  <tr key={i}>
                    <td className="truncate">
                      {u.model} <span className="text-faint">({u.tier})</span>
                    </td>
                    <td>{u.purpose}</td>
                    <td className="text-right">
                      {u.calls}
                      {u.errors ? <span className="text-crimson"> ({u.errors} failed)</span> : ''}
                    </td>
                    <td className="text-right">{(u.input + u.output).toLocaleString()}</td>
                    <td className="text-right">{u.usd === null ? '—' : `$${u.usd.toFixed(4)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="text-[12px] text-faint">No model calls yet.</div>
          )}
        </Card>
      </div>
    </div>
  )
}

function MissionEdit({ id, m }: { id: string; m: MissionView['mission'] }) {
  const [act, busy] = useAct()
  const [budget, setBudget] = useState(String(m.budgetTokens))
  if (['completed', 'cancelled'].includes(m.status)) return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
      <label className="flex items-center gap-1">
        Priority
        <select className="hud-input !h-7 !py-0 text-[11px]" value={m.priority} onChange={(e) => void act('p', () => call('wf.updateMission', id, { priority: Number(e.target.value) }), 'Priority changed')}>
          {[1, 2, 3, 4, 5].map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1">
        Token budget
        <input className="hud-input !h-7 w-28 !py-0 text-[11px]" type="number" min={10000} step={10000} value={budget} onChange={(e) => setBudget(e.target.value)} aria-label="Mission token budget" />
      </label>
      <Btn small busy={busy === 'b'} disabled={Number(budget) === m.budgetTokens || Number(budget) < 10000} onClick={() => void act('b', () => call('wf.updateMission', id, { budgetTokens: Number(budget) }), 'Budget changed')}>
        Set
      </Btn>
    </div>
  )
}

/** A layered DAG: columns by dependency depth, edges from each dependency; colour + label by status. */
function TaskGraph({ tasks, selected, onSelect }: { tasks: TaskView[]; selected: string | null; onSelect: (id: string) => void }) {
  const layout = useMemo(() => {
    const byKey = new Map(tasks.map((t) => [t.key, t]))
    const level = new Map<string, number>()
    const lv = (k: string, seen = new Set<string>()): number => {
      if (level.has(k)) return level.get(k)!
      if (seen.has(k)) return 0
      seen.add(k)
      const t = byKey.get(k)
      const l = t && t.dependsOn.length ? 1 + Math.max(...t.dependsOn.map((d) => lv(d, seen))) : 0
      level.set(k, l)
      return l
    }
    tasks.forEach((t) => lv(t.key))
    const cols: TaskView[][] = []
    for (const t of tasks) (cols[level.get(t.key)!] ??= []).push(t)
    const NW = 190
    const NH = 54
    const GX = 60
    const GY = 14
    const pos = new Map<string, { x: number; y: number }>()
    const H = Math.max(...cols.map((c) => c.length)) * (NH + GY) + 10
    cols.forEach((c, i) => c.forEach((t, j) => pos.set(t.key, { x: 10 + i * (NW + GX), y: (H - c.length * (NH + GY)) / 2 + j * (NH + GY) + 5 })))
    return { pos, W: cols.length * (NW + GX) + 10, H, NW, NH }
  }, [tasks])
  if (!tasks.length) return <div className="text-[12px] text-faint">JARVIS is planning the tasks…</div>
  return (
    <div className="overflow-x-auto scroll-thin" data-testid="wf-task-graph">
      <svg width={layout.W} height={layout.H} role="img" aria-label="Task dependency graph">
        <defs>
          <marker id="wfarrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="rgba(170,200,230,0.5)" />
          </marker>
        </defs>
        {tasks.flatMap((t) =>
          t.dependsOn.map((d) => {
            const a = layout.pos.get(d)
            const b = layout.pos.get(t.key)
            if (!a || !b) return null
            const live = t.status === 'running' || t.status === 'queued'
            return <path key={`${d}-${t.key}`} d={`M${a.x + layout.NW},${a.y + layout.NH / 2} C${a.x + layout.NW + 30},${a.y + layout.NH / 2} ${b.x - 30},${b.y + layout.NH / 2} ${b.x},${b.y + layout.NH / 2}`} fill="none" stroke={live ? '#5fe3ff' : 'rgba(170,200,230,0.35)'} strokeWidth={live ? 1.6 : 1} strokeDasharray={live ? '4 4' : undefined} className={live ? 'wf-flow' : undefined} markerEnd="url(#wfarrow)" />
          })
        )}
        {tasks.map((t) => {
          const p = layout.pos.get(t.key)!
          const c = t.blocked ? '#ff5470' : TASK_COLOR[t.status]
          return (
            <g key={t.id} transform={`translate(${p.x},${p.y})`} className="cursor-pointer" onClick={() => onSelect(t.id)} role="button" aria-label={`${t.title}: ${t.status}`} data-testid={`wf-task-${t.key}`} data-status={t.status}>
              <rect width={layout.NW} height={layout.NH} rx={3} fill={selected === t.id ? 'rgba(95,227,255,0.12)' : 'rgba(8,20,36,0.9)'} stroke={c} strokeWidth={t.status === 'running' ? 1.8 : 1} />
              <rect width={3} height={layout.NH} fill={c} />
              <text x={10} y={16} fontSize={11} fill="rgba(225,240,255,0.95)">
                {t.title.length > 27 ? `${t.title.slice(0, 26)}…` : t.title}
              </text>
              <text x={10} y={31} fontSize={9.5} fill="rgba(170,200,230,0.75)">
                {t.agentName.length > 30 ? `${t.agentName.slice(0, 29)}…` : t.agentName}
              </text>
              <text x={10} y={46} fontSize={9} fill={c} className="font-display" letterSpacing={1}>
                {(t.blocked ? 'blocked' : t.status.replace('_', ' ')).toUpperCase()}
                {t.revisions ? ` · REV ${t.revisions}` : ''}
                {t.verification?.passed === true ? ' · ✓' : t.verification?.passed === false ? ' · ✗' : ''}
              </text>
              {t.status === 'running' && <circle cx={layout.NW - 10} cy={10} r={3.5} fill={t.agentState ? STATE_COLOR[t.agentState] : '#5fe3ff'} className="animate-pulse" />}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function TaskInspector({ t, openAgent, onClose, missionOpen }: { t: TaskView; openAgent: (id: string) => void; onClose: () => void; missionOpen: boolean }) {
  const agents = useLive(() => call('wf.agents'), [], ['workforce'])
  const [act, busy] = useAct()
  const [objective, setObjective] = useState(t.objective)
  const canChange = missionOpen && ['pending', 'queued', 'failed', 'awaiting_approval'].includes(t.status) && t.key !== 'synthesis'
  return (
    <Card title={`Task: ${t.title}`} right={<button aria-label="Close task" onClick={onClose} className="text-muted hover:text-accent"><X size={14} /></button>} testid="wf-task-inspector">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <MissionStatus s={t.blocked ? 'blocked' : t.status} />
        <Chip>{t.kind}</Chip>
        {t.important && <Chip tone="warn">important</Chip>}
        <button className="text-accent hover:underline" onClick={() => t.agentId && openAgent(t.agentId)}>
          {t.agentName}
        </button>
        <span className="text-faint">{t.departmentName}</span>
        {t.agentState && <StateDot s={t.agentState} />}
        <span className="text-faint">
          attempt {t.attempts}/{t.maxAttempts} · {t.revisions} revision(s) · {(t.usedInput + t.usedOutput).toLocaleString()} tokens{t.model ? ` · ${t.model}` : ''}
        </span>
      </div>
      <div className="mt-1 text-[11.5px] text-accent">{t.stage}</div>
      {t.error && <div className="mt-1 text-[11.5px] text-crimson">{t.error}</div>}
      <div className="mt-2 grid gap-3 lg:grid-cols-2">
        <div className="space-y-2 text-[12px]">
          <div>
            <div className="text-faint">Objective</div>
            {canChange ? (
              <div className="space-y-1">
                <textarea className="hud-input h-20 w-full" value={objective} onChange={(e) => setObjective(e.target.value)} aria-label="Task objective" />
                {objective !== t.objective && (
                  <Btn small busy={busy === 'obj'} onClick={() => void act('obj', () => call('wf.updateTask', t.id, { objective }), 'Objective changed')}>
                    Save objective
                  </Btn>
                )}
              </div>
            ) : (
              <div className="whitespace-pre-wrap text-ink/90">{t.objective}</div>
            )}
          </div>
          {t.deliverable && (
            <div>
              <div className="text-faint">Deliverable</div>
              <div className="text-ink/90">{t.deliverable}</div>
            </div>
          )}
          {t.dependsOn.length > 0 && <div className="text-faint">Depends on: {t.dependsOn.join(', ')}</div>}
          {t.feedback && (
            <div className="rounded-sm border border-amber/30 px-2 py-1.5">
              <div className="text-amber">Revision requested</div>
              <div className="whitespace-pre-wrap text-ink/85">{t.feedback}</div>
            </div>
          )}
          {canChange && (
            <div className="flex flex-wrap items-center gap-1.5">
              <select className="hud-input !h-7 !py-0 text-[11px]" defaultValue="" onChange={(e) => e.target.value && void act('re', () => call('wf.updateTask', t.id, { agentId: e.target.value }), 'Reassigned')} aria-label="Reassign task">
                <option value="">Reassign to…</option>
                {agents.data
                  ?.filter((a) => a.id !== t.agentId)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.departmentName.replace(' Intelligence', '')})
                    </option>
                  ))}
              </select>
              <select className="hud-input !h-7 !py-0 text-[11px]" value={t.priority} onChange={(e) => void act('pr', () => call('wf.updateTask', t.id, { priority: Number(e.target.value) }), 'Priority changed')} aria-label="Task priority">
                {[1, 2, 3, 4, 5].map((p) => (
                  <option key={p} value={p}>
                    priority {p}
                  </option>
                ))}
              </select>
              {t.status === 'failed' && (
                <Btn small busy={busy === 'retry'} onClick={() => void act('retry', () => call('wf.updateTask', t.id, { action: 'retry' }), 'Retrying')}>
                  <RefreshCw size={11} /> Retry
                </Btn>
              )}
              <Btn small busy={busy === 'skip'} onClick={() => void act('skip', () => call('wf.updateTask', t.id, { action: 'skip' }), 'Skipped')}>
                <SkipForward size={11} /> Skip
              </Btn>
            </div>
          )}
        </div>
        <div className="space-y-2 text-[12px]">
          {t.summary && (
            <div>
              <div className="text-faint">Summary</div>
              <div className="text-ink/90">{t.summary}</div>
            </div>
          )}
          {t.reasoning && (
            <div>
              <div className="text-faint">Reasoning summary (as reported by the agent)</div>
              <div className="text-ink/80">{t.reasoning}</div>
            </div>
          )}
          {t.evidence.length > 0 && (
            <div>
              <div className="text-faint">Evidence</div>
              {t.evidence.map((e, i) => (
                <div key={i} className="truncate">
                  <Chip>{e.type}</Chip> {e.type === 'url' ? <a className="text-accent hover:underline" href={e.ref} onClick={(ev) => (ev.preventDefault(), void call('app.openExternal', e.ref))}>{e.ref}</a> : e.ref}
                  {e.note ? <span className="text-faint"> — {e.note}</span> : ''}
                </div>
              ))}
            </div>
          )}
          {t.verification && (
            <div>
              <div className="text-faint">
                Verification: {t.verification.passed === null ? 'not machine-verifiable' : t.verification.passed ? 'passed' : 'failed'} ({t.verification.method})
              </div>
              {t.verification.checks.map((c, i) => (
                <div key={i} className={c.passed === false ? 'text-crimson' : c.passed ? 'text-[#3ddc84]' : 'text-muted'}>
                  {c.passed === null ? '○' : c.passed ? '✓' : '✗'} {c.name} — {c.detail}
                </div>
              ))}
            </div>
          )}
          {t.review && (
            <div>
              <div className="text-faint">
                Peer review: {t.review.verdict} · {t.review.score}/5
              </div>
              {t.review.issues.map((x, i) => (
                <div key={i} className="text-ink/80">
                  • {x}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {t.result && (
        <details className="mt-2" open={t.key === 'synthesis'}>
          <summary className="cursor-pointer text-[12px] text-muted">Result</summary>
          <div className="mt-1 text-[12.5px] whitespace-pre-wrap text-ink/90">{t.result}</div>
        </details>
      )}
    </Card>
  )
}

function AddTask({ missionId, tasks, onDone }: { missionId: string; tasks: TaskView[]; onDone: () => void }) {
  const agents = useLive(() => call('wf.agents'), [], ['workforce'])
  const [title, setTitle] = useState('')
  const [objective, setObjective] = useState('')
  const [agentId, setAgentId] = useState('')
  const [deps, setDeps] = useState<string[]>([])
  const [act, busy] = useAct()
  return (
    <div className="space-y-1.5 rounded-sm border border-white/[0.07] p-2 text-[12px]">
      <input className="hud-input w-full" placeholder="Task title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea className="hud-input h-16 w-full" placeholder="What exactly should be done?" value={objective} onChange={(e) => setObjective(e.target.value)} />
      <div className="flex flex-wrap items-center gap-1.5">
        <select className="hud-input !h-7 !py-0 text-[11px]" value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label="Assign to">
          <option value="">Assign to…</option>
          {agents.data?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <span className="text-faint">after:</span>
        {tasks
          .filter((t) => t.key !== 'synthesis')
          .map((t) => (
            <label key={t.key} className="flex items-center gap-1">
              <input type="checkbox" checked={deps.includes(t.key)} onChange={(e) => setDeps(e.target.checked ? [...deps, t.key] : deps.filter((x) => x !== t.key))} />
              {t.key}
            </label>
          ))}
      </div>
      <div className="flex gap-1.5">
        <Btn small primary busy={busy === 'add'} disabled={title.length < 3 || objective.length < 10 || !agentId} onClick={() => void act('add', () => call('wf.addTask', missionId, { title, objective, agentId, dependsOn: deps }), 'Task added').then((ok) => ok && onDone())}>
          Add task
        </Btn>
        <Btn small onClick={onDone}>
          Cancel
        </Btn>
      </div>
    </div>
  )
}

// ================================================================ APPROVALS
export function ApprovalCard({ a }: { a: ApprovalView }) {
  const [act, busy] = useAct()
  return (
    <div className={`mb-2 rounded-sm border px-3 py-2 text-[12px] ${a.level === 'restricted' ? 'border-crimson/40' : 'border-amber/40'}`} data-testid={`wf-approval-${a.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        {a.level === 'restricted' ? <ShieldAlert size={13} className="text-crimson" /> : <ShieldCheck size={13} className="text-amber" />}
        <span className="text-[13px] text-ink">{a.action}</span>
        <LevelChip l={a.level} />
        <span className="text-faint">{when(a.createdAt)}</span>
      </div>
      <div className="mt-1 grid gap-x-3 gap-y-0.5 md:grid-cols-[110px_1fr]">
        <span className="text-faint">Requested by</span>
        <span>
          {a.agentName}
          {a.missionTitle ? ` · mission “${a.missionTitle}”` : ''}
        </span>
        <span className="text-faint">Why</span>
        <span>{a.why}</span>
        <span className="text-faint">Affects</span>
        <span>{a.systems}</span>
        <span className="text-faint">Reversible</span>
        <span>{a.reversible}</span>
        <span className="text-faint">Exact action</span>
        <code className="truncate text-[11px] text-ink/80" title={JSON.stringify(a.input)}>
          {a.tool}({JSON.stringify(a.input).slice(0, 220)})
        </code>
      </div>
      {a.status === 'pending' ? (
        <div className="mt-2 flex gap-1.5">
          <Btn small primary busy={busy === 'yes'} onClick={() => void act('yes', () => call('wf.decide', a.id, true), 'Approved')} testid="wf-approve">
            <CheckCircle2 size={11} /> Approve
          </Btn>
          <Btn small danger busy={busy === 'no'} onClick={() => void act('no', () => call('wf.decide', a.id, false), 'Rejected')} testid="wf-reject">
            Reject
          </Btn>
          <Btn small busy={busy === 'cancel'} onClick={() => void act('cancel', () => call('wf.cancelApproval', a.id), 'Cancelled')}>
            Cancel request
          </Btn>
        </div>
      ) : (
        <div className="mt-1 text-[11.5px] text-muted">
          {a.status}
          {a.outcome ? ` — ${a.outcome.slice(0, 300)}` : ''}
        </div>
      )}
      {a.status === 'pending' && a.level === 'restricted' && <div className="mt-1 text-[10.5px] text-faint">Restricted: JARVIS may also ask you to confirm once more when it runs.</div>}
    </div>
  )
}

export function ApprovalQueue({ openMission }: { openMission: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const q = useLive(() => call('wf.approvals', all ? { status: ['pending', 'approved', 'rejected', 'cancelled', 'executed', 'failed'] } : undefined), [all], ['workforce'])
  return (
    <div className="space-y-2" data-testid="wf-approval-queue">
      <div className="flex items-center gap-2">
        <h3 className="font-display text-[11px] tracking-[0.2em] text-accent uppercase">Approval queue</h3>
        <label className="ml-auto flex items-center gap-1 text-[11px] text-muted">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show decided
        </label>
      </div>
      <p className="text-[11.5px] text-muted">Agents never act above Independent on their own. Each request here says what would happen, why, what it affects and whether it can be undone. Only you can approve; approved actions run through JARVIS’s normal tool permissions.</p>
      {q.data?.length ? (
        q.data.map((a) => (
          <div key={a.id}>
            <ApprovalCard a={a} />
            {a.missionId && (
              <button className="-mt-1 mb-2 text-[11px] text-accent hover:underline" onClick={() => openMission(a.missionId!)}>
                Open mission
              </button>
            )}
          </div>
        ))
      ) : (
        <Empty>Nothing waiting for your approval.</Empty>
      )}
    </div>
  )
}

// ================================================================ COLLABORATION
const TYPE_TONE: Partial<Record<MessageType, 'warn' | 'bad' | 'ok' | 'ai'>> = { conflict: 'bad', decision: 'warn', finding: 'ai', report: 'ok', feedback: 'warn', review: 'ai' }

function MessageRow({ m, compact, openMission, openAgent }: { m: import('@shared/workforce').MessageView; compact?: boolean; openMission?: (id: string) => void; openAgent?: (id: string) => void }) {
  return (
    <div className={`rounded-sm ${compact ? '' : 'border border-white/[0.06] px-2.5 py-2'} text-[12px]`} data-testid={compact ? undefined : `wf-msg-${m.type}`}>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <Chip tone={TYPE_TONE[m.type]}>{m.type}</Chip>
        <button className="text-ink hover:text-accent" onClick={() => openAgent?.(m.sender)}>
          {m.senderName}
        </button>
        <span className="text-faint">→</span>
        <button className="text-ink/80 hover:text-accent" onClick={() => openAgent?.(m.recipient)}>
          {m.recipientName}
        </button>
        <span className="text-faint">{when(m.createdAt)}</span>
        {!compact && m.missionTitle && m.missionId && (
          <button className="truncate text-accent hover:underline" onClick={() => openMission?.(m.missionId!)}>
            {m.missionTitle}
          </button>
        )}
      </div>
      <div className="text-ink/90">{m.subject}</div>
      {!compact && m.body && <div className="mt-0.5 text-[11.5px] whitespace-pre-wrap text-ink/75">{m.body.slice(0, 1200)}</div>}
      {!compact && m.evidence.length > 0 && <div className="mt-0.5 text-[11px] text-faint">Evidence: {m.evidence.map((e) => e.ref).join(' · ')}</div>}
    </div>
  )
}

export function Collaboration({ openMission, openAgent }: { openMission: (id: string) => void; openAgent: (id: string) => void }) {
  const [types, setTypes] = useState<MessageType[]>([])
  const f = useLive(() => call('wf.collaboration', { types: types.length ? types : undefined, limit: 200 }), [types.join(',')], ['workforce'])
  const toggle = (t: MessageType) => setTypes((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))
  const conflicts = (f.data ?? []).filter((m) => m.type === 'conflict').length
  return (
    <div className="space-y-2" data-testid="wf-collaboration">
      <div className="flex flex-wrap items-center gap-1.5">
        {MESSAGE_TYPES.filter((t) => t !== 'status').map((t) => (
          <button key={t} onClick={() => toggle(t)} aria-pressed={types.includes(t)} className={`rounded-sm border px-2 py-0.5 text-[11px] ${types.includes(t) ? 'border-[rgba(var(--accent-rgb),0.5)] text-accent' : 'border-white/10 text-muted'}`}>
            {t === 'finding' ? 'shared findings' : t === 'request' ? 'requests' : t === 'review' ? 'review requests' : t === 'conflict' ? 'conflicting conclusions' : t === 'decision' ? 'director decisions' : `${t}s`}
          </button>
        ))}
        {conflicts > 0 && <span className="text-[11px] text-crimson">{conflicts} conflict(s) shown</span>}
      </div>
      <p className="text-[11px] text-faint">Structured messages between agents, directors and JARVIS, with their evidence. Reasoning shown is each agent’s own short summary, never a hidden chain of thought.</p>
      {f.data?.length ? f.data.map((m) => <MessageRow key={m.id} m={m} openMission={openMission} openAgent={openAgent} />) : <Empty>No messages yet. They appear as agents work on missions.</Empty>}
    </div>
  )
}

// ================================================================ PERFORMANCE
export function Performance({ openAgent }: { openAgent: (id: string) => void }) {
  const p = useLive(() => call('wf.performance'), [], ['workforce'])
  const [act, busy] = useAct()
  const [sort, setSort] = useState<'reliability' | 'finished' | 'tokens'>('finished')
  if (p.error) return <Empty>{p.error}</Empty>
  if (!p.data) return null
  const d = p.data
  const v = d.verification
  const checked = v.passed + v.failed
  const rows = [...d.agents].filter((a) => a.stats.finished > 0 || a.lifecycle === 'active').sort((a, b) => (sort === 'reliability' ? (b.reliability.score ?? -1) - (a.reliability.score ?? -1) : sort === 'tokens' ? b.stats.tokens - a.stats.tokens : b.stats.finished - a.stats.finished))
  const ts = (dd: string) => Date.parse(`${dd}T12:00:00`)
  const avg = d.history.filter((h) => h.avgMs !== null)
  return (
    <div className="space-y-3" data-testid="wf-performance">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat label="Missions completed (60 d)" value={d.history.reduce((n, h) => n + h.completed, 0)} sub={`${d.history.reduce((n, h) => n + h.failed, 0)} failed · ${d.history.reduce((n, h) => n + h.cancelled, 0)} cancelled`} />
        <Stat label="Average execution time" value={avg.length ? secs(avg.reduce((n, h) => n + h.avgMs!, 0) / avg.length) : '—'} sub="per completed mission" />
        <Stat label="Verification success" value={checked ? pct(v.passed / checked) : '—'} sub={`${v.passed} passed · ${v.failed} failed · ${v.unverifiable} not checkable`} />
        <Stat label="Tokens (60 d)" value={(d.usage.input + d.usage.output).toLocaleString()} sub={`${d.usage.calls} calls · ${d.usage.errors} errors${d.usage.unreported ? ` · ${d.usage.unreported} without usage data` : ''}`} />
        <Stat label="Estimated cost (60 d)" value={d.usage.unpriced ? '—' : `$${d.usage.usd.toFixed(2)}`} sub={d.usage.unpriced ? `${d.usage.unpriced} call(s) on models without a price — add prices in Settings` : 'from the prices you set'} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Mission completion history">
          {d.history.length >= 2 ? (
            <LineChart
              title="Missions finished per day"
              height={190}
              series={[
                { id: 'c', label: 'Completed', color: SERIES[0], points: d.history.map((h) => ({ x: ts(h.day), y: h.completed })) },
                { id: 'f', label: 'Failed', color: SERIES[1], points: d.history.map((h) => ({ x: ts(h.day), y: h.failed })) }
              ]}
              formatX={(x) => new Date(x).toLocaleDateString([], { month: 'short', day: 'numeric' })}
              formatY={(y) => String(Math.round(y))}
            />
          ) : (
            <Empty>Not enough history yet (needs missions finished on at least two days).</Empty>
          )}
        </Card>
        <Card title="Resource usage">
          {d.usage.byDay.length >= 2 ? (
            <LineChart title="Tokens per day" height={190} series={[{ id: 't', label: 'Tokens', color: SERIES[0], points: d.usage.byDay.map((x) => ({ x: ts(x.day), y: x.tokens })) }]} formatX={(x) => new Date(x).toLocaleDateString([], { month: 'short', day: 'numeric' })} formatY={(y) => Math.round(y).toLocaleString()} />
          ) : (
            <Empty>Not enough history yet (needs usage on at least two days).</Empty>
          )}
          {d.usage.byModel.length > 0 && (
            <table className="mt-2 w-full text-[11.5px]">
              <thead className="text-faint">
                <tr>
                  <th className="text-left font-normal">Model (tier)</th>
                  <th className="text-right font-normal">Calls</th>
                  <th className="text-right font-normal">Errors</th>
                  <th className="text-right font-normal">Avg latency</th>
                  <th className="text-right font-normal">Cost</th>
                </tr>
              </thead>
              <tbody>
                {d.usage.byModel.map((m) => (
                  <tr key={`${m.model}-${m.tier}`}>
                    <td>
                      {m.model} <span className="text-faint">({m.tier})</span>
                    </td>
                    <td className="text-right">{m.calls}</td>
                    <td className="text-right">{m.errors}</td>
                    <td className="text-right">{secs(m.avgMs)}</td>
                    <td className="text-right">{m.usd === null ? '—' : `$${m.usd.toFixed(3)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <Card title="Department productivity">
        <table className="w-full text-[12px]">
          <thead className="text-faint">
            <tr>
              <th className="text-left font-normal">Department</th>
              <th className="text-right font-normal">Tasks finished</th>
              <th className="text-right font-normal">Completed</th>
              <th className="text-right font-normal">Failed</th>
              <th className="text-right font-normal">Avg task time</th>
              <th className="text-right font-normal">Tokens</th>
            </tr>
          </thead>
          <tbody>
            {d.departments.map((x) => (
              <tr key={x.id}>
                <td>{x.name}</td>
                <td className="text-right">{x.finished}</td>
                <td className="text-right">{x.completed}</td>
                <td className="text-right">{x.failed}</td>
                <td className="text-right">{secs(x.avgMs)}</td>
                <td className="text-right">{x.tokens.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card
        title="Agent reliability"
        right={
          <select className="hud-input !h-7 !py-0 text-[11px]" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort agents">
            <option value="finished">by tasks</option>
            <option value="reliability">by reliability</option>
            <option value="tokens">by tokens</option>
          </select>
        }
      >
        <p className="mb-1.5 text-[11px] text-faint">Reliability = share of finished tasks completed × share of machine-checked results that passed verification. Shown only after 3 finished tasks. Hover a score for its calculation.</p>
        <table className="w-full text-[12px]">
          <thead className="text-faint">
            <tr>
              <th className="text-left font-normal">Agent</th>
              <th className="text-right font-normal">Reliability</th>
              <th className="text-right font-normal">Tasks</th>
              <th className="text-right font-normal">Verified</th>
              <th className="text-right font-normal">Review avg</th>
              <th className="text-right font-normal">Retries / revisions</th>
              <th className="text-right font-normal">Corrections</th>
              <th className="text-right font-normal">Avg time</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className={a.lifecycle === 'archived' ? 'opacity-55' : ''}>
                <td>
                  <button className="hover:text-accent" onClick={() => openAgent(a.id)}>
                    {a.name}
                  </button>
                </td>
                <td className="text-right" title={a.reliability.explain}>
                  {a.reliability.score === null ? <span className="text-faint">—</span> : pct(a.reliability.score)}
                </td>
                <td className="text-right">
                  {a.stats.completed}/{a.stats.finished}
                </td>
                <td className="text-right">
                  {a.stats.verifiedPassed}/{a.stats.verifiedPassed + a.stats.verifiedFailed}
                </td>
                <td className="text-right">{a.stats.reviews ? (a.stats.reviewScoreSum / a.stats.reviews).toFixed(1) : '—'}</td>
                <td className="text-right">
                  {a.stats.retries} / {a.stats.revisions}
                </td>
                <td className="text-right">{a.stats.corrections}</td>
                <td className="text-right">{secs(a.stats.avgMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Self-improvement analysis" right={<Btn small busy={busy === 'an'} onClick={() => void act('an', () => call('wf.analyze'), 'Analysis complete')}>Analyse now</Btn>}>
        <p className="mb-1.5 text-[11px] text-faint">Runs daily from measurements only. Findings become proposals in the Evolution Centre; with auto-optimisation on (Settings), only reversible low-risk changes are applied, and each can be undone from the agent’s history.</p>
        {d.analysis ? (
          d.analysis.findings.length ? (
            d.analysis.findings.map((f, i) => (
              <div key={i} className="mb-1.5 text-[12px]">
                <Chip tone={f.applied ? 'ok' : 'warn'}>{f.applied ? 'applied' : f.kind}</Chip> <span className="text-ink">{f.title}</span>
                <div className="text-[11.5px] text-muted">{f.detail}</div>
              </div>
            ))
          ) : (
            <div className="text-[12px] text-faint">No issues found (last run {when(d.analysis.at)}).</div>
          )
        ) : (
          <div className="text-[12px] text-faint">Not run yet.</div>
        )}
      </Card>
    </div>
  )
}

// ================================================================ SETTINGS (+ background missions)
export function WorkforceSettingsPanel() {
  const s = useLive(() => call('wf.settings'), [], ['workforce'])
  const models = useLive(() => call('wf.models'), [], ['workforce', 'settings'])
  const [act] = useAct()
  if (!s.data) return null
  const v: WorkforceSettings = s.data
  const save = (patch: Partial<WorkforceSettings>) => void act('s', () => call('wf.updateSettings', patch), 'Saved')
  const num = (label: string, k: keyof WorkforceSettings, hint: string, min: number, max: number, step = 1) => (
    <label className="space-y-0.5">
      <span className="text-muted">{label}</span>
      <input className="hud-input w-full" type="number" min={min} max={max} step={step} defaultValue={v[k] as number} onBlur={(e) => Number(e.target.value) !== v[k] && save({ [k]: Number(e.target.value) } as Partial<WorkforceSettings>)} aria-label={label} />
      <span className="block text-[10.5px] text-faint">{hint}</span>
    </label>
  )
  return (
    <div className="space-y-3" data-testid="wf-settings">
      <Card title="Workforce">
        <div className="grid gap-3 text-[12px] md:grid-cols-3">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={v.enabled} onChange={(e) => save({ enabled: e.target.checked })} /> Agent Workforce on
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={v.approveJarvisMissions} onChange={(e) => save({ approveJarvisMissions: e.target.checked })} /> Missions JARVIS starts itself wait for my approval
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={v.autoOptimize} onChange={(e) => save({ autoOptimize: e.target.checked })} /> Apply reversible low-risk optimisations automatically
          </label>
          <label className="space-y-0.5">
            <span className="text-muted">Peer review</span>
            <select className="hud-input w-full" value={v.peerReview} onChange={(e) => save({ peerReview: e.target.value as WorkforceSettings['peerReview'] })}>
              <option value="important">Important tasks and priority 1–2 missions</option>
              <option value="always">Every task</option>
              <option value="off">Off (evidence checks only)</option>
            </select>
          </label>
        </div>
      </Card>
      <Card title="Limits">
        <div className="grid gap-3 text-[12px] md:grid-cols-4">
          {num('Agents at once', 'maxConcurrentAgents', 'The most tasks that run at the same time.', 1, 10)}
          {num('AI requests at once', 'maxModelRequests', 'All agents share one connection to your AI provider.', 1, 10)}
          <label className="space-y-0.5">
            <span className="flex items-center gap-1.5 text-muted"><input type="checkbox" checked={v.adaptive} onChange={(e) => save({ adaptive: e.target.checked })} data-testid="wf-adaptive" />Follow the load</span>
            <span className="block text-[10.5px] text-faint">Fewer agents when the Mac is busy, fewer AI requests when the provider asks to slow down.</span>
          </label>
          {num('Tasks per mission', 'maxTasksPerMission', 'Including the final synthesis.', 2, 20)}
          {num('Delegation depth', 'maxDelegationDepth', '0 = agents cannot delegate.', 0, 3)}
          {num('Temporary specialists', 'maxTemporaryAgents', 'Active at once.', 0, 20)}
          {num('Steps per task', 'maxStepsPerTask', 'Model calls one agent may make per task.', 2, 16)}
          {num('Tokens per request', 'maxRequestTokens', 'Older tool results are trimmed to stay under it (Groq free tier: keep below 8,000).', 2500, 200000, 500)}
          {num('Mission token budget', 'defaultMissionTokens', 'Default for new missions.', 10000, 2000000, 10000)}
          {num('Daily token budget', 'dailyTokens', 'All workforce activity per day.', 20000, 20000000, 50000)}
          <label className="space-y-0.5">
            <span className="text-muted">Mission cost limit (USD)</span>
            <input className="hud-input w-full" type="number" min={0} step={0.5} defaultValue={v.missionUsd ?? ''} placeholder="none" onBlur={(e) => save({ missionUsd: e.target.value ? Number(e.target.value) : null })} />
            <span className="block text-[10.5px] text-faint">Enforced only for models you priced below.</span>
          </label>
        </div>
      </Card>
      <Card title="Model routing">
        <p className="mb-2 text-[11.5px] text-muted">Each task runs on a tier: light for routine operations, standard for research and analysis, deep for planning, reviews and the final synthesis. Leave a tier empty to use your AI provider’s default for it. If a model fails, the next tier’s model is tried.</p>
        <div className="grid gap-3 text-[12px] md:grid-cols-3">
          {(['light', 'standard', 'deep'] as ModelTier[]).map((t) => (
            <label key={t} className="space-y-0.5">
              <span className="text-muted capitalize">{t}</span>
              <input className="hud-input w-full" defaultValue={v.models[t] ?? ''} placeholder={models.data?.tiers[t] ?? ''} onBlur={(e) => (e.target.value.trim() || null) !== v.models[t] && save({ models: { ...v.models, [t]: e.target.value.trim() || null } })} aria-label={`${t} model`} />
              <span className="block text-[10.5px] text-faint">In use: {models.data?.tiers[t] ?? '—'}</span>
            </label>
          ))}
        </div>
      </Card>
      <PricesCard v={v} save={save} models={models.data ? [...new Set(Object.values(models.data.tiers).filter((x): x is string => !!x))] : []} />
      <SchedulesCard />
    </div>
  )
}

function PricesCard({ v, save, models }: { v: WorkforceSettings; save: (p: Partial<WorkforceSettings>) => void; models: string[] }) {
  const names = [...new Set([...models, ...Object.keys(v.prices)])]
  return (
    <Card title="Model prices (for cost estimates)">
      <p className="mb-2 text-[11.5px] text-muted">JARVIS doesn’t assume prices. Enter what your provider charges (USD per 1 million tokens) to see costs and enforce cost limits; tokens are always tracked.</p>
      <div className="space-y-1.5 text-[12px]">
        {names.map((m) => (
          <div key={m} className="grid grid-cols-[1fr_120px_120px] items-center gap-2">
            <span className="truncate font-mono">{m}</span>
            <input className="hud-input" type="number" min={0} step={0.01} placeholder="input $/1M" defaultValue={v.prices[m]?.input ?? ''} onBlur={(e) => save({ prices: { ...v.prices, [m]: { input: Number(e.target.value || 0), output: v.prices[m]?.output ?? 0 } } })} aria-label={`${m} input price`} />
            <input className="hud-input" type="number" min={0} step={0.01} placeholder="output $/1M" defaultValue={v.prices[m]?.output ?? ''} onBlur={(e) => save({ prices: { ...v.prices, [m]: { input: v.prices[m]?.input ?? 0, output: Number(e.target.value || 0) } } })} aria-label={`${m} output price`} />
          </div>
        ))}
      </div>
    </Card>
  )
}

function SchedulesCard() {
  const list = useLive(() => call('wf.schedules'), [], ['workforce'])
  const events = useLive(() => call('wf.events'), [], [])
  const [f, setF] = useState<{ title: string; objective: string; mode: 'recur' | 'event'; recur: string; event: string }>({ title: '', objective: '', mode: 'recur', recur: 'daily@07:30', event: 'knowledge.discovery' })
  const [act, busy] = useAct()
  const toggle = (s: WfSchedule) => void act(`t${s.id}`, () => call('wf.saveSchedule', { id: s.id, title: s.title, objective: s.objective, recur: s.recur, event: s.event, enabled: !s.enabled, budgetTokens: s.budgetTokens }), s.enabled ? 'Paused' : 'Resumed')
  return (
    <Card title="Background missions" testid="wf-schedules">
      <p className="mb-2 text-[11.5px] text-muted">Objectives the workforce works on by itself — on a schedule or when something happens in JARVIS. They only use the sources and tools the agents are permitted, run while JARVIS is running on this Mac (missed runs resume when it is back, never while it sleeps), and anything consequential still waits for your approval.</p>
      {list.data?.map((s) => (
        <div key={s.id} className="mb-1.5 flex items-center gap-2 text-[12px]">
          <span className={`min-w-0 flex-1 truncate ${s.enabled ? 'text-ink' : 'text-faint'}`}>
            {s.title} <span className="text-faint">— {s.recur ? describeRule(s.recur) : `when ${events.data?.[s.event!] ?? s.event}`}</span>
          </span>
          <span className="text-faint">{s.lastRunAt ? `last ${day(s.lastRunAt)}` : 'not run yet'}</span>
          <Btn small busy={busy === `t${s.id}`} onClick={() => toggle(s)}>
            {s.enabled ? <Pause size={11} /> : <Play size={11} />}
          </Btn>
          <Btn small danger onClick={() => void act(`d${s.id}`, () => call('wf.deleteSchedule', s.id), 'Deleted')}>
            <Trash2 size={11} />
          </Btn>
        </div>
      ))}
      <div className="mt-2 grid gap-2 rounded-sm border border-white/[0.07] p-2 text-[12px] md:grid-cols-2">
        <input className="hud-input" placeholder="Title (e.g. Morning project review)" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="Background mission title" />
        <div className="flex items-center gap-1.5">
          <select className="hud-input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as 'recur' | 'event' })}>
            <option value="recur">On a schedule</option>
            <option value="event">When something happens</option>
          </select>
          {f.mode === 'recur' ? (
            <input className="hud-input flex-1" value={f.recur} onChange={(e) => setF({ ...f, recur: e.target.value })} title="daily@07:30 · weekdays@08:00 · weekly:mon@09:00 · every:6h" aria-label="Schedule rule" />
          ) : (
            <select className="hud-input flex-1" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value })}>
              {Object.entries(events.data ?? {}).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </div>
        <textarea className="hud-input h-16 md:col-span-2" placeholder="Objective (e.g. Check my active projects for missed deadlines and incomplete tasks, and prepare recommendations)" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} aria-label="Background mission objective" />
        <div className="md:col-span-2">
          <Btn small primary busy={busy === 'add'} disabled={f.title.length < 2 || f.objective.length < 8} onClick={() => void act('add', () => call('wf.saveSchedule', { title: f.title, objective: f.objective, recur: f.mode === 'recur' ? f.recur : null, event: f.mode === 'event' ? f.event : null, enabled: true }), 'Background mission saved').then((ok) => ok && setF({ ...f, title: '', objective: '' }))}>
            <Plus size={11} /> Add background mission
          </Btn>
        </div>
      </div>
    </Card>
  )
}
