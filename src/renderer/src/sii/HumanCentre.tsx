// HUMAN DEVELOPMENT (Evolution Centre): profile, domains, skills with evidence-based assessments,
// exercises, development plans; Goals (Performance Intelligence goals, milestones, tasks and calendar
// blocks — one goal system); Insights with evidence, confidence, dismiss and challenge; weekly reviews.
import { useState } from 'react'
import { CalendarPlus, Check, Sparkles, Wand2 } from 'lucide-react'
import type { Assessment, Skill } from '@shared/sii'
import { LEVELS } from '@shared/sii'
import { call } from '../lib/rpc'
import { useStore } from '../state/store'
import { Btn, Card, Empty, OriginBadge, Stat, day, pct, useAct, useLive, when } from './ui'

const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)

function LevelBar({ s }: { s: Skill }) {
  const cell = (n: number) => {
    const demo = s.demonstratedLevel !== null && n <= s.demonstratedLevel
    const self = s.selfLevel !== null && n <= s.selfLevel
    return <span key={n} className={`h-2 flex-1 rounded-[1px] ${demo ? 'bg-accent' : self ? 'bg-[#b49cff]/45' : 'bg-white/8'} ${n === s.targetLevel ? 'outline outline-1 outline-amber/70' : ''}`} />
  }
  return (
    <div className="w-36">
      <div className="flex gap-0.5">{[1, 2, 3, 4, 5].map(cell)}</div>
      <div className="mt-0.5 text-[10px] text-faint">
        <span className="text-accent">■</span> shown {s.demonstratedLevel ? LEVELS[s.demonstratedLevel] : '—'} · <span className="text-[#b49cff]">■</span> self {s.selfLevel ? LEVELS[s.selfLevel] : '—'} · target {LEVELS[s.targetLevel]}
      </div>
    </div>
  )
}

export function HumanTab() {
  const prof = useLive(() => call('hd.profile'), [], ['evolution'])
  const doms = useLive(() => call('hd.domains'), [], ['evolution'])
  const skills = useLive(() => call('hd.skills'), [], ['evolution'])
  const plans = useLive(() => call('hd.plans'), [], ['evolution', 'performance'])
  const recent = useLive(() => call('hd.assessments'), [], ['evolution'])
  const insights = useLive(() => call('hd.insights', 'open'), [], ['evolution', 'performance'])
  const [sel, setSel] = useState<number | null>(null)
  const [act, busy] = useAct()
  const [newSkill, setNewSkill] = useState({ name: '', domainId: 0, target: 3 })
  const [domName, setDomName] = useState('')
  const active = (doms.data ?? []).filter((d) => d.active)
  const s = skills.data?.find((x) => x.id === sel) ?? null
  return (
    <div className="space-y-3" data-testid="human-development">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Skills in development" value={(skills.data ?? []).filter((x) => x.status === 'active').length} sub={`${(skills.data ?? []).filter((x) => x.status === 'achieved').length} targets reached`} />
        <Stat label="Active plans" value={(plans.data ?? []).filter((p) => p.status === 'active').length} sub={`${(plans.data ?? []).reduce((a, p) => a + p.steps.filter((x) => x.done).length, 0)} steps done`} />
        <Stat label="Assessments" value={recent.data?.length ?? 0} sub="self-ratings kept separate from demonstrated work" />
        <Stat label="Open insights" value={insights.data?.length ?? 0} />
      </div>
      <div className="grid gap-3 xl:grid-cols-[1fr_1fr]">
        <ProfileCard prof={prof.data} reload={prof.reload} />
        <Card title="Development domains" right={<span className="text-[11px] text-faint">hide what you don’t use</span>}>
          <div className="flex flex-wrap gap-1">
            {(doms.data ?? []).map((d) => (
              <button key={d.id} onClick={() => void act(`d${d.id}`, () => call('hd.setDomainActive', d.id, !d.active)).then(doms.reload)} aria-pressed={d.active} className={`rounded-sm border px-2 py-0.5 text-[11.5px] ${d.active ? 'border-[rgba(var(--accent-rgb),0.35)] text-ink' : 'border-white/5 text-faint line-through'}`}>{d.name}</button>
            ))}
          </div>
          <div className="mt-2 flex gap-1.5">
            <input className="hud-input min-w-0 flex-1 !py-1" placeholder="Custom domain (e.g. Music production)" value={domName} onChange={(e) => setDomName(e.target.value)} aria-label="Custom domain" />
            <Btn small disabled={!domName.trim()} onClick={() => void act('nd', () => call('hd.addDomain', domName.trim()), 'Domain added.').then(() => (setDomName(''), doms.reload()))}>Add</Btn>
          </div>
        </Card>
      </div>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card title="Skills being developed">
          <div className="mb-2 flex flex-wrap items-center gap-1.5" data-testid="add-skill">
            <input className="hud-input min-w-0 flex-1 !py-1" placeholder="New skill (e.g. SQL query optimisation)" value={newSkill.name} onChange={(e) => setNewSkill({ ...newSkill, name: e.target.value })} aria-label="Skill name" />
            <select className="hud-input !w-auto !py-1 text-[12px]" value={newSkill.domainId} onChange={(e) => setNewSkill({ ...newSkill, domainId: Number(e.target.value) })} aria-label="Skill domain">
              <option value={0}>Domain…</option>
              {active.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select className="hud-input !w-auto !py-1 text-[12px]" value={newSkill.target} onChange={(e) => setNewSkill({ ...newSkill, target: Number(e.target.value) })} aria-label="Target level">
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Target: {LEVELS[n]}</option>)}
            </select>
            <Btn small primary disabled={!newSkill.name.trim() || !newSkill.domainId} onClick={() => void act('ns', async () => setSel((await call('hd.addSkill', { domainId: newSkill.domainId, name: newSkill.name.trim(), targetLevel: newSkill.target })).id), 'Skill added. Record a baseline to start measuring.').then(() => (setNewSkill({ ...newSkill, name: '' }), skills.reload()))}>Add skill</Btn>
          </div>
          {skills.data?.length ? skills.data.map((x) => (
            <button key={x.id} onClick={() => setSel(x.id)} className={`mb-1 flex w-full items-center gap-3 rounded-sm border px-2 py-1.5 text-left ${sel === x.id ? 'border-[rgba(var(--accent-rgb),0.45)] bg-accent-soft' : 'border-white/[0.06] hover:border-white/15'}`} data-testid={`skill-${x.id}`}>
              <div className="min-w-0 flex-1"><div className="truncate text-[12.5px]">{x.name}</div><div className="text-[10.5px] text-faint">{x.domain} · {x.status}</div></div>
              <LevelBar s={x} />
            </button>
          )) : <Empty>No skills yet. Add one you want to develop; JARVIS measures progress from demonstrated work, not guesses.</Empty>}
        </Card>
        {s ? <SkillDetail s={s} reload={() => (skills.reload(), recent.reload())} /> : <Empty>Select a skill to assess it, practise it and see its history.</Empty>}
      </div>
      <PlansCard plans={plans.data ?? []} skills={skills.data ?? []} domains={active} reload={plans.reload} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="Recent assessments">
          {recent.data?.length ? recent.data.slice(0, 10).map((a) => <AssessRow key={a.id} a={a} skill={skills.data?.find((x) => x.id === a.skillId)?.name} />) : <Empty>No assessments yet.</Empty>}
        </Card>
        <Card title="Recommended next steps">
          {insights.data?.filter((i) => i.action).length ? insights.data.filter((i) => i.action).slice(0, 6).map((i) => <div key={i.id} className="py-0.5 text-[12.5px]"><span className={i.relevance === 'high' ? 'text-amber' : 'text-accent'}>→</span> {i.action} <span className="text-[11px] text-faint">({i.title})</span></div>) : <Empty>Generate insights (Insights tab) for evidence-based next steps.</Empty>}
        </Card>
      </div>
    </div>
  )
}

function ProfileCard({ prof, reload }: { prof: import('@shared/sii').HdProfile | null; reload: () => void }) {
  const [edit, setEdit] = useState(false)
  const [f, setF] = useState({ objectives: '', interests: '', priorities: '', prefs: '', hours: '' })
  const [act, busy] = useAct()
  const start = () => (setF({ objectives: prof?.objectives.join('\n') ?? '', interests: prof?.interests.join('\n') ?? '', priorities: prof?.priorities.join('\n') ?? '', prefs: prof?.learningPreferences ?? '', hours: prof?.weeklyHours?.toString() ?? '' }), setEdit(true))
  return (
    <Card title="Personal development profile" right={edit ? null : <Btn small onClick={start} testid="edit-profile">Edit</Btn>}>
      {edit ? (
        <div className="space-y-1.5 text-[12px]" data-testid="profile-form">
          {([['objectives', 'Objectives (one per line)'], ['interests', 'Interests'], ['priorities', 'Development priorities']] as const).map(([k, label]) => (
            <label key={k} className="block">{label}<textarea className="hud-input mt-0.5 min-h-14 w-full" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} aria-label={label} /></label>
          ))}
          <label className="block">Learning preferences<input className="hud-input mt-0.5 w-full" value={f.prefs} onChange={(e) => setF({ ...f, prefs: e.target.value })} aria-label="Learning preferences" placeholder="e.g. hands-on projects, short videos, spaced practice" /></label>
          <label className="flex items-center gap-2">Hours available per week<input type="number" min={0} max={100} className="hud-input !w-20" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} aria-label="Hours per week" /></label>
          <div className="flex gap-1.5">
            <Btn small primary busy={busy === 'p'} onClick={() => void act('p', () => call('hd.saveProfile', { objectives: lines(f.objectives), interests: lines(f.interests), priorities: lines(f.priorities), learningPreferences: f.prefs, weeklyHours: f.hours === '' ? null : Number(f.hours) }), 'Profile saved.').then(() => (setEdit(false), reload()))} testid="save-profile">Save</Btn>
            <Btn small onClick={() => setEdit(false)}>Cancel</Btn>
          </div>
        </div>
      ) : prof && (prof.objectives.length || prof.interests.length || prof.learningPreferences) ? (
        <dl className="grid grid-cols-[130px_1fr] gap-y-1 text-[12px]">
          <dt className="text-faint">Objectives</dt><dd>{prof.objectives.join(' · ') || '—'}</dd>
          <dt className="text-faint">Interests</dt><dd>{prof.interests.join(' · ') || '—'}</dd>
          <dt className="text-faint">Priorities</dt><dd>{prof.priorities.join(' · ') || '—'}</dd>
          <dt className="text-faint">Learning</dt><dd>{prof.learningPreferences || '—'}</dd>
          <dt className="text-faint">Time</dt><dd>{prof.weeklyHours !== null ? `${prof.weeklyHours} h / week` : '—'}</dd>
          <dt className="text-faint">Updated</dt><dd>{when(prof.updatedAt)}</dd>
        </dl>
      ) : <Empty>Tell JARVIS what you are working towards. You can edit, export or delete this at any time.</Empty>}
    </Card>
  )
}

const AssessRow = ({ a, skill }: { a: Assessment; skill?: string }) => (
  <div className="border-t border-white/5 py-1 text-[12px] first:border-t-0">
    <span className="text-faint">{day(a.at)}</span> {skill ? <b className="font-normal text-ink">{skill}</b> : null} · <span className={a.kind === 'self' ? 'text-[#b49cff]' : 'text-accent'}>{a.kind === 'self' ? 'self-rated' : a.kind}</span> {LEVELS[a.level]} {a.source === 'ai-evaluated' && <OriginBadge o="ai" />}
    {a.evidence && <div className="text-[11.5px] text-muted">{a.evidence.slice(0, 200)}</div>}
  </div>
)

function SkillDetail({ s, reload }: { s: Skill; reload: () => void }) {
  const hist = useLive(() => call('hd.assessments', s.id), [s.id], ['evolution'])
  const ex = useLive(() => call('hd.exercises', s.id), [s.id], ['evolution'])
  const [act, busy] = useAct()
  const [a, setA] = useState<{ kind: Assessment['kind']; level: number; evidence: string }>({ kind: 'self', level: 2, evidence: '' })
  const [prompt, setPrompt] = useState('')
  const [subs, setSubs] = useState<Record<number, string>>({})
  const r = () => (hist.reload(), ex.reload(), reload())
  return (
    <Card title={s.name} right={<><span className="text-[11px] text-faint">{s.domain}</span><Btn small danger onClick={() => confirm(`Delete ${s.name} and its assessments?`) && void act('del', () => call('hd.deleteSkill', s.id)).then(reload)}>Delete</Btn></>} testid="skill-detail">
      <LevelBar s={s} />
      <div className="mt-2.5 rounded-sm border border-white/[0.06] p-2" data-testid="assess-form">
        <div className="mb-1 text-[11px] text-faint">Record an assessment — a demonstrated level needs evidence (the work, result or test).</div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select className="hud-input !w-auto !py-1 text-[12px]" value={a.kind} onChange={(e) => setA({ ...a, kind: e.target.value as Assessment['kind'] })} aria-label="Assessment kind">
            <option value="self">Self-rating (confidence)</option><option value="baseline">Baseline (demonstrated)</option><option value="demonstrated">Demonstrated</option>
          </select>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={a.level} onChange={(e) => setA({ ...a, level: Number(e.target.value) })} aria-label="Level">
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{LEVELS[n]}</option>)}
          </select>
          <Btn small primary busy={busy === 'as'} onClick={() => void act('as', () => call('hd.assess', s.id, a), 'Assessment recorded.').then((ok) => ok && (setA({ ...a, evidence: '' }), r()))} testid="record-assessment">Record</Btn>
        </div>
        {a.kind !== 'self' && <textarea className="hud-input mt-1.5 min-h-14 w-full text-[12px]" placeholder="Evidence: what did you do, and what was the result?" value={a.evidence} onChange={(e) => setA({ ...a, evidence: e.target.value })} aria-label="Evidence" />}
      </div>
      <div className="mt-2.5">
        <div className="mb-1 flex items-center gap-2 font-display text-[9px] tracking-[0.2em] text-accent/80 uppercase">Exercises and challenges</div>
        <div className="flex gap-1.5">
          <input className="hud-input min-w-0 flex-1 !py-1 text-[12px]" placeholder="Your own exercise…" value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label="Exercise" />
          <Btn small disabled={prompt.trim().length < 3} onClick={() => void act('ae', () => call('hd.addExercise', s.id, prompt.trim())).then(() => (setPrompt(''), ex.reload()))}>Add</Btn>
          <Btn small busy={busy === 'sg'} onClick={() => void act('sg', () => call('hd.suggestExercise', s.id), 'Exercise drafted (AI).').then(ex.reload)}><Wand2 size={11} /> Suggest</Btn>
        </div>
        {(ex.data ?? []).map((e) => (
          <div key={e.id} className="mt-1.5 rounded-sm border border-white/[0.06] p-2 text-[12px]">
            <div className="flex items-center gap-2"><OriginBadge o={e.origin === 'ai' ? 'ai' : 'user'} /><span className="text-[10.5px] text-faint">{e.status} · {day(e.createdAt)}</span></div>
            <div className="mt-1 whitespace-pre-wrap">{e.prompt}</div>
            {e.status === 'open' && (
              <div className="mt-1.5 space-y-1">
                <textarea className="hud-input min-h-14 w-full text-[12px]" placeholder="Paste your work or describe the result" value={subs[e.id] ?? ''} onChange={(ev) => setSubs({ ...subs, [e.id]: ev.target.value })} aria-label="Submission" />
                <Btn small disabled={!subs[e.id]?.trim()} onClick={() => void act(`sb${e.id}`, () => call('hd.submitExercise', e.id, subs[e.id])).then(ex.reload)}>Submit</Btn>
              </div>
            )}
            {e.status === 'submitted' && <Btn small busy={busy === `ev${e.id}`} onClick={() => void act(`ev${e.id}`, () => call('hd.evaluateExercise', e.id), 'Evaluated: a demonstrated assessment was recorded.').then(r)}>Evaluate my work</Btn>}
            {e.evaluation && <div className="mt-1 text-[11.5px]"><b className="text-accent">{LEVELS[e.evaluation.level]}</b> · strengths: {e.evaluation.strengths} · gaps: {e.evaluation.gaps} · next: {e.evaluation.next}</div>}
          </div>
        ))}
      </div>
      <div className="mt-2.5">
        <div className="mb-1 font-display text-[9px] tracking-[0.2em] text-accent/80 uppercase">History</div>
        {hist.data?.length ? [...hist.data].reverse().map((x) => <AssessRow key={x.id} a={x} />) : <div className="text-[12px] text-faint">No assessments yet — record a baseline first.</div>}
      </div>
    </Card>
  )
}

function PlansCard({ plans, skills, domains, reload }: { plans: import('@shared/sii').DevPlan[]; skills: Skill[]; domains: import('@shared/sii').HdDomain[]; reload: () => void }) {
  const [act, busy] = useAct()
  // Ticks show at once; the saved state replaces them when the plan reloads.
  const [tick, setTick] = useState<Record<string, boolean>>({})
  const [f, setF] = useState({ objective: '', skillId: 0, domainId: 0, target: '', steps: '' })
  const create = (ai: boolean) =>
    void act(ai ? 'ai' : 'pl', () => call('hd.createPlan', { objective: f.objective.trim(), skillId: f.skillId || null, domainId: f.domainId || null, targetDate: f.target || null, ai, steps: ai ? undefined : lines(f.steps).map((t) => ({ title: t, kind: /assess|test|exam/i.test(t) ? 'assess' as const : /learn|read|course|study/i.test(t) ? 'learn' as const : 'practice' as const, resource: null, due: null })) }), 'Plan created (with a Performance goal and milestones).').then((ok) => ok && (setF({ objective: '', skillId: 0, domainId: 0, target: '', steps: '' }), reload()))
  return (
    <Card title="Development plans">
      <div className="mb-2 space-y-1.5 rounded-sm border border-white/[0.06] p-2" data-testid="new-plan-form">
        <input className="hud-input w-full !py-1" placeholder="Objective (e.g. Ship a full-stack side project by March)" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} aria-label="Plan objective" />
        <div className="flex flex-wrap gap-1.5">
          <select className="hud-input !w-auto !py-1 text-[12px]" value={f.skillId} onChange={(e) => setF({ ...f, skillId: Number(e.target.value) })} aria-label="Plan skill"><option value={0}>Skill (optional)</option>{skills.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={f.domainId} onChange={(e) => setF({ ...f, domainId: Number(e.target.value) })} aria-label="Plan domain"><option value={0}>Domain (optional)</option>{domains.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          <input type="date" className="hud-input !w-auto !py-1 text-[12px]" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} aria-label="Target date" />
        </div>
        <textarea className="hud-input min-h-14 w-full text-[12px]" placeholder="Your steps, one per line — or let JARVIS draft them" value={f.steps} onChange={(e) => setF({ ...f, steps: e.target.value })} aria-label="Plan steps" />
        <div className="flex gap-1.5">
          <Btn small primary busy={busy === 'pl'} disabled={f.objective.trim().length < 3 || !lines(f.steps).length} onClick={() => create(false)} testid="create-plan">Create plan</Btn>
          <Btn small busy={busy === 'ai'} disabled={f.objective.trim().length < 3} onClick={() => create(true)}><Sparkles size={11} /> Draft with JARVIS</Btn>
        </div>
      </div>
      {plans.length ? plans.map((p) => (
        <div key={p.id} className="mb-2 rounded-sm border border-white/[0.06] p-2.5" data-testid={`plan-${p.id}`}>
          <div className="flex items-center gap-2"><span className="text-[12.5px] text-ink">{p.objective}</span><OriginBadge o={p.origin} /><span className="text-[11px] text-faint">{p.status} · {p.steps.filter((s) => s.done).length}/{p.steps.length} steps</span>
            <span className="ml-auto flex gap-1"><Btn small busy={busy === `ad${p.id}`} onClick={() => void act(`ad${p.id}`, () => call('hd.adaptPlan', p.id), 'Plan adapted to your progress.').then(reload)}>Adapt to progress</Btn>{p.status === 'active' && <Btn small onClick={() => void act(`ar${p.id}`, () => call('hd.archivePlan', p.id)).then(reload)}>Archive</Btn>}</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/5"><div className="h-full bg-accent" style={{ width: `${(p.steps.filter((s) => s.done).length / Math.max(1, p.steps.length)) * 100}%` }} /></div>
          <ul className="mt-1.5 space-y-0.5">
            {p.steps.map((s, i) => (
              <li key={i} className="flex items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={tick[`${p.id}-${i}`] ?? s.done}
                  onChange={(e) => {
                    const k = `${p.id}-${i}`
                    const v = e.target.checked
                    setTick((t) => ({ ...t, [k]: v }))
                    void act(`st${k}`, () => call('hd.setStep', p.id, i, v)).then(() => {
                      setTick(({ [k]: _done, ...rest }) => rest)
                      reload()
                    })
                  }}
                  aria-label={`Step ${s.title}`}
                />
                <span className={s.done ? 'text-faint line-through' : ''}>{s.title}</span>
                <span className="text-[10.5px] text-faint">{s.kind}{s.due ? ` · due ${s.due}` : ''}{s.resource ? ` · ${s.resource}` : ''}</span>
              </li>
            ))}
          </ul>
          {p.adjustments.length > 0 && <div className="mt-1 text-[11px] text-muted">Last adjustment {day(p.adjustments.at(-1)!.at)}: {p.adjustments.at(-1)!.change} ({p.adjustments.at(-1)!.reason})</div>}
        </div>
      )) : <Empty>No plans yet. A plan becomes a Performance goal with one milestone per step, so tasks and calendar blocks work as usual.</Empty>}
    </Card>
  )
}

// ---------------------------------------------------------------- Goals
export function GoalsTab() {
  const goals = useLive(() => call('hd.goals'), [], ['evolution', 'performance', 'tasks'])
  const skills = useLive(() => call('hd.skills'), [], ['evolution'])
  const doms = useLive(() => call('hd.domains'), [], ['evolution'])
  const [act, busy] = useAct()
  const [f, setF] = useState({ name: '', target: '', priority: 'medium' as 'low' | 'medium' | 'high' | 'critical', domainId: 0, skillId: 0 })
  const [sel, setSel] = useState<number | null>(null)
  const [ms, setMs] = useState('')
  const [task, setTask] = useState('')
  const [sugg, setSugg] = useState<{ name: string; deadline: string | null; why: string }[] | null>(null)
  const g = goals.data?.find((x) => x.id === sel) ?? null
  const reload = () => goals.reload()
  return (
    <div className="space-y-3" data-testid="goals-tab">
      <Card title="New goal" right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => useStore.setState({ centerView: 'performance' })}>Open Performance Intelligence →</button>}>
        <div className="flex flex-wrap items-center gap-1.5">
          <input className="hud-input min-w-0 flex-1 !py-1" placeholder="Goal name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Goal name" />
          <input type="date" className="hud-input !w-auto !py-1 text-[12px]" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} aria-label="Goal target date" />
          <select className="hud-input !w-auto !py-1 text-[12px]" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as typeof f.priority })} aria-label="Goal priority">{['low', 'medium', 'high', 'critical'].map((p) => <option key={p} value={p}>{p}</option>)}</select>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={f.domainId} onChange={(e) => setF({ ...f, domainId: Number(e.target.value) })} aria-label="Goal domain"><option value={0}>Domain</option>{(doms.data ?? []).filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          <select className="hud-input !w-auto !py-1 text-[12px]" value={f.skillId} onChange={(e) => setF({ ...f, skillId: Number(e.target.value) })} aria-label="Goal skill"><option value={0}>Related skill</option>{(skills.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <Btn small primary busy={busy === 'g'} disabled={!f.name.trim()} onClick={() => void act('g', async () => setSel((await call('hd.createGoal', { name: f.name.trim(), targetDate: f.target || null, priority: f.priority, domainId: f.domainId || null, skillIds: f.skillId ? [f.skillId] : [] })).id), 'Goal created.').then(() => (setF({ ...f, name: '' }), reload()))} testid="create-goal">Create goal</Btn>
        </div>
      </Card>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card title={`Goals (${goals.data?.length ?? 0})`}>
          {goals.data?.length ? goals.data.map((x) => (
            <button key={x.id} onClick={() => (setSel(x.id), setSugg(null))} className={`mb-1 block w-full rounded-sm border px-2 py-1.5 text-left ${sel === x.id ? 'border-[rgba(var(--accent-rgb),0.45)] bg-accent-soft' : 'border-white/[0.06] hover:border-white/15'}`} data-testid={`goal-${x.id}`}>
              <div className="flex items-center gap-2 text-[12.5px]"><span className="min-w-0 flex-1 truncate">{x.name}</span><span className={`text-[10.5px] ${x.status === 'at_risk' ? 'text-amber' : 'text-faint'}`}>{x.status.replace('_', ' ')}</span><span className="font-mono text-[11px]">{Math.round(x.progress)}%</span></div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/5"><div className={`h-full ${x.status === 'at_risk' ? 'bg-amber' : 'bg-accent'}`} style={{ width: `${x.progress}%` }} /></div>
              <div className="mt-0.5 text-[10.5px] text-faint">{x.targetDate ? `due ${x.targetDate}` : 'no deadline'} · {x.milestones.length} milestones · {x.tasks.length} tasks{x.skills.length ? ` · ${x.skills.length} skill(s)` : ''}{x.planId ? ' · development plan' : ''}</div>
            </button>
          )) : <Empty>No goals yet.</Empty>}
        </Card>
        {g ? (
          <Card title={g.name} right={<span className="text-[11px] text-faint">{Math.round(g.progress)}% · {g.progressSource}</span>} testid="goal-detail">
            <div className="text-[12px] text-muted">{g.description || 'No description.'}</div>
            <div className="mt-1 text-[12px]">Forecast: {g.forecast.projected ? `finishes around ${g.forecast.projected} (estimate from ${g.forecast.basisDays} days of history)` : g.forecast.note || 'not enough progress history yet'} · risk {g.risk.level.replace('_', ' ')}</div>
            <div className="mt-2.5 font-display text-[9px] tracking-[0.2em] text-accent/80 uppercase">Milestones</div>
            {g.milestones.map((m) => (
              <label key={m.id} className="flex items-center gap-2 py-0.5 text-[12px]"><input type="checkbox" checked={m.status === 'completed'} onChange={(e) => void act(`m${m.id}`, () => call('performance.updateMilestone', m.id, { status: e.target.checked ? 'completed' : 'active' })).then(reload)} /><span className={m.status === 'completed' ? 'text-faint line-through' : ''}>{m.name}</span><span className="text-[10.5px] text-faint">{m.deadline ? `due ${m.deadline}` : ''} · {Math.round(m.progress)}%</span></label>
            ))}
            <div className="mt-1 flex gap-1.5">
              <input className="hud-input min-w-0 flex-1 !py-1 text-[12px]" placeholder="New milestone" value={ms} onChange={(e) => setMs(e.target.value)} aria-label="New milestone" />
              <Btn small disabled={!ms.trim()} onClick={() => void act('am', () => call('performance.addMilestone', g.id, { name: ms.trim() })).then(() => (setMs(''), reload()))}>Add</Btn>
              <Btn small busy={busy === 'sm'} onClick={() => void act('sm', async () => setSugg(await call('hd.suggestMilestones', g.id)))}><Wand2 size={11} /> Suggest</Btn>
            </div>
            {sugg && (
              <div className="mt-1.5 rounded-sm border border-[#b49cff]/25 p-2 text-[12px]">
                <div className="mb-1 flex items-center gap-2"><OriginBadge o="ai" /><span className="text-faint">Suggestions — add the ones you want</span></div>
                {sugg.map((x, i) => <div key={i} className="flex items-center gap-2 py-0.5"><span className="min-w-0 flex-1">{x.name}{x.deadline ? ` (by ${x.deadline})` : ''} <span className="text-[11px] text-muted">— {x.why}</span></span><Btn small onClick={() => void act(`ms${i}`, () => call('performance.addMilestone', g.id, { name: x.name, deadline: x.deadline })).then(() => (setSugg(sugg.filter((_, j) => j !== i)), reload()))}><Check size={11} /></Btn></div>)}
                {!sugg.length && <div className="text-faint">No new suggestions.</div>}
              </div>
            )}
            <div className="mt-2.5 font-display text-[9px] tracking-[0.2em] text-accent/80 uppercase">Tasks (JARVIS Tasks)</div>
            {g.tasks.map((t) => <div key={t.id} className={`text-[12px] ${t.completedAt ? 'text-faint line-through' : ''}`}>• {t.title}{t.dueAt ? <span className="text-[10.5px] text-faint"> · due {day(t.dueAt)}</span> : null}</div>)}
            <div className="mt-1 flex gap-1.5">
              <input className="hud-input min-w-0 flex-1 !py-1 text-[12px]" placeholder="New task for this goal" value={task} onChange={(e) => setTask(e.target.value)} aria-label="New task" />
              <Btn small disabled={!task.trim()} onClick={() => void act('at', () => call('performance.createTask', { goalId: g.id, title: task.trim() }), 'Task added to your Tasks.').then(() => (setTask(''), reload()))}>Add task</Btn>
              <Btn small busy={busy === 'cal'} onClick={() => void act('cal', async () => {
                const slots = await call('performance.freeSlots', 7)
                const slot = slots.find((s) => s.minutes >= 60)
                if (!slot) throw new Error('No free hour in your calendar in the next 7 days.')
                await call('performance.proposeBlock', g.id, slot.start, 60)
              }, 'Proposed a 1-hour session in your next free slot — approve it in Performance Intelligence.')}><CalendarPlus size={11} /> Schedule a session</Btn>
            </div>
          </Card>
        ) : <Empty>Select a goal for milestones, tasks and scheduling.</Empty>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Insights
export function InsightsTab() {
  const [status, setStatus] = useState<'open' | 'dismissed' | 'challenged' | 'all'>('open')
  const ins = useLive(() => call('hd.insights', status), [status], ['evolution', 'performance'])
  const rev = useLive(() => call('hd.reviews'), [], ['evolution'])
  const [act, busy] = useAct()
  const [note, setNote] = useState<Record<number, string>>({})
  return (
    <div className="space-y-3" data-testid="insights-tab">
      <div className="flex flex-wrap items-center gap-1.5">
        <Btn primary busy={busy === 'gen'} onClick={() => void act('gen', async () => {
          const n = await call('hd.generateInsights')
          return n
        }, 'Insights updated from your recorded data.').then(ins.reload)} testid="generate-insights">Generate insights</Btn>
        <Btn busy={busy === 'rev'} onClick={() => void act('rev', () => call('hd.weeklyReview'), 'Weekly review recorded.').then(rev.reload)}>Run weekly review</Btn>
        <div className="ml-2 flex gap-1 text-[11.5px]">
          {(['open', 'challenged', 'dismissed', 'all'] as const).map((s) => <button key={s} className={`rounded-sm px-1.5 py-0.5 ${status === s ? 'bg-accent-soft text-accent' : 'text-muted hover:text-ink'}`} onClick={() => setStatus(s)}>{s}</button>)}
        </div>
      </div>
      {ins.data?.length ? ins.data.map((i) => (
        <Card key={i.id} title={i.title} right={<><OriginBadge o={i.origin} /><span className={`text-[11px] ${i.relevance === 'high' ? 'text-amber' : 'text-faint'}`}>{i.relevance} relevance</span><span className="text-[11px] text-faint">confidence {pct(i.confidence)} · {day(i.at)}</span></>} testid={`insight-${i.id}`}>
          <p className="text-[12.5px]">{i.body}</p>
          <div className="mt-1.5 text-[11.5px]">
            <div className="text-faint">Evidence</div>
            {i.evidence.map((e, k) => <div key={k}><span className={e.measured ? 'text-[#3ddc84]' : 'text-[#b49cff]'}>{e.measured ? '▲' : '◆'}</span> {e.summary} <span className="text-faint">({e.ref})</span></div>)}
          </div>
          {i.action && <div className="mt-1.5 text-[12px]"><span className="text-accent">Suggested action:</span> {i.action}</div>}
          {i.challenge && <div className="mt-1 text-[12px] text-amber">You challenged this: “{i.challenge}”</div>}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {i.status !== 'dismissed' && <Btn small onClick={() => void act(`d${i.id}`, () => call('hd.setInsight', i.id, 'dismissed')).then(ins.reload)}>Dismiss</Btn>}
            {i.status !== 'open' && <Btn small onClick={() => void act(`o${i.id}`, () => call('hd.setInsight', i.id, 'open')).then(ins.reload)}>Reopen</Btn>}
            <input className="hud-input min-w-0 flex-1 !py-0.5 text-[12px]" placeholder="Disagree? Say why…" value={note[i.id] ?? ''} onChange={(e) => setNote({ ...note, [i.id]: e.target.value })} aria-label="Challenge note" />
            <Btn small disabled={!note[i.id]?.trim()} onClick={() => void act(`c${i.id}`, () => call('hd.setInsight', i.id, 'challenged', note[i.id]), 'Recorded your challenge.').then(ins.reload)}>Challenge</Btn>
          </div>
        </Card>
      )) : <Empty>{ins.data ? 'No insights in this view. Insights come from your goals, assessments and plans — each one shows its evidence.' : 'Loading…'}</Empty>}
      <Card title="Weekly development reviews">
        {rev.data?.length ? rev.data.map((r) => <div key={r.id} className="border-t border-white/5 py-1 text-[12.5px] first:border-t-0">{r.summary}</div>) : <Empty>No review yet.</Empty>}
      </Card>
    </div>
  )
}
