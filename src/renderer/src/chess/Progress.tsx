// Progress & Statistics: skill estimates with confidence, rating history, training consistency, puzzle
// results by concept, weaknesses, chess memories (from the shared Memory panel), availability for the
// daily plan, learning goals in Performance Intelligence, and data controls.
import { useState } from 'react'
import { Brain, Target, Trash2 } from 'lucide-react'
import type { ChessStats } from '@shared/chess/types'
import { SKILL_LABEL, SKILLS } from '@shared/chess/skills'
import { useStore } from '../state/store'
import { act, call, goTo, Section, useChess } from './ui'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const SK_COLOR = ['#5ab0ff', '#3ddc84', '#ffd24d', '#c58cff', '#ff9f43', '#ff6b8b', '#5fe0d8']

export function Progress() {
  const [p, reloadP] = useChess(() => call('chess.profile'))
  const [st] = useChess<ChessStats>(() => call('chess.stats', 90))
  const [weak, reloadW] = useChess(() => call('chess.weaknesses', true))
  const [mems] = useChess(() => call('chess.memories'))
  const [goals, reloadG] = useChess(() => call('chess.goals'))
  if (!p || !st) return <div className="text-[13px] text-faint">Loading…</div>
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-4">
        {[
          ['Training (90 days)', `${Math.round(st.totals.minutes / 60)} h ${st.totals.minutes % 60} m`],
          ['Day streak', String(st.totals.streak)],
          ['Puzzles solved', `${st.totals.solved}/${st.totals.puzzles}`],
          ['Games (W/D/L)', `${st.games.won}/${st.games.drawn}/${st.games.lost}`]
        ].map(([l, v]) => (
          <div key={l} className="rounded-[3px] border border-white/[0.07] bg-[rgba(6,12,19,0.72)] p-3">
            <div className="text-[10.5px] tracking-[0.1em] text-faint uppercase">{l}</div>
            <div className="data mt-1 text-[20px] text-ink">{v}</div>
          </div>
        ))}
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Section title="Skill estimates (training ratings — not FIDE)">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-[10.5px] text-faint"><th className="font-normal">Skill</th><th className="font-normal">Estimate</th><th className="font-normal">95% range</th><th className="font-normal">Confidence</th><th className="font-normal">Exercises</th></tr>
            </thead>
            <tbody>
              {p.skills.map((s) => (
                <tr key={s.skill} className="border-t border-white/5">
                  <td className="py-1">{s.label}</td>
                  <td className="data">{s.shown ?? '—'}</td>
                  <td className="text-faint">{s.range ? `${s.range[0]}–${s.range[1]}` : 'not enough evidence'}</td>
                  <td className={s.confidence === 'high' ? 'text-[#3ddc84]' : s.confidence === 'medium' ? 'text-ink' : 'text-faint'}>{s.confidence}</td>
                  <td className="text-faint">{s.n}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[10.5px] text-faint">{p.note} Each estimate is a Glicko rating updated from exercises of known difficulty (Lichess puzzle ratings for puzzles); uncertainty grows again after time away.</p>
          {!p.assessed && <button className="hud-btn mt-2 !text-[11px]" onClick={() => goTo('assessment')}>Take the placement assessment</button>}
          {p.assessed && <button className="mt-2 text-[11px] text-muted hover:text-accent" onClick={() => goTo('assessment')}>Retake the assessment</button>}
        </Section>
        <Section title="Rating history">
          <RatingChart st={st} />
        </Section>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Section title="Training consistency (last 90 days)">
          <Heat st={st} />
        </Section>
        <Section title="Puzzles by concept">
          {!st.byConcept.length && <p className="text-[12.5px] text-muted">No puzzle attempts yet.</p>}
          {st.byConcept.slice(0, 12).map((c) => (
            <div key={c.concept} className="grid grid-cols-[1fr_8rem_3.5rem] items-center gap-2 py-0.5 text-[12px]" title={`${c.solved} of ${c.attempts} solved`}>
              <button className="truncate text-left hover:text-accent" onClick={() => goTo(`tactics:concept=${c.concept}`)}>{c.label}</button>
              <div className="h-1.5 rounded-full bg-white/[0.06]"><div className="h-1.5 rounded-full bg-accent" style={{ width: `${(c.solved / c.attempts) * 100}%` }} /></div>
              <span className="data text-right text-faint">{c.solved}/{c.attempts}</span>
            </div>
          ))}
        </Section>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Section title="Weaknesses">
          {!weak?.length && <p className="text-[12.5px] text-muted">None recorded. A concept is flagged after at least 3 misses and a 50% miss rate in its last 10 attempts, and resolved after 5 of the last 6 are correct.</p>}
          {weak?.map((w) => (
            <div key={w.concept} className="flex items-center gap-2 border-b border-white/5 py-1.5 text-[12.5px] last:border-0">
              <span className={`w-16 text-[10.5px] uppercase ${w.status === 'active' ? 'text-amber' : w.status === 'resolved' ? 'text-[#3ddc84]' : 'text-faint'}`}>{w.status}</span>
              <span className="flex-1">{w.label} <span className="text-faint">· {w.recent}{w.nextReview && w.status === 'active' ? ` · review ${new Date(w.nextReview).toLocaleDateString()}` : ''}</span></span>
              <button className="text-[11px] text-muted hover:text-accent" onClick={() => goTo(`lessons:target:${w.concept}`)}>Targeted lesson</button>
              {w.status !== 'dismissed' && <button className="text-[11px] text-muted hover:text-crimson" onClick={() => act(call('chess.dismissWeakness', w.concept)).then(reloadW)}>Dismiss</button>}
            </div>
          ))}
        </Section>
        <Section title="What JARVIS remembers about your chess" right={<button className="flex items-center gap-1 text-[11px] text-muted hover:text-accent" onClick={() => useStore.setState({ workspace: null, centerView: null, deckTab: 'memory' })}><Brain size={11} /> Memory panel</button>}>
          {!mems?.length && <p className="text-[12.5px] text-muted">Nothing yet. Chess facts (skill profile, recurring weaknesses, repertoire, preferences) are stored as ordinary JARVIS memories — edit or delete them in the Memory panel and the tutor follows your changes.</p>}
          {mems?.map((m) => (
            <div key={m.key} className="border-b border-white/5 py-1.5 text-[12.5px] last:border-0">
              {m.content}
              {!m.managed && <span className="ml-1 text-[10.5px] text-faint">(edited by you — JARVIS no longer updates it)</span>}
            </div>
          ))}
        </Section>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Availability values={p.availability} onSaved={reloadP} />
        <Goals goals={goals ?? []} tracking={p.tracking} goalId={p.goalId} onChange={() => (reloadG(), reloadP())} />
      </div>
      <Section title="Preferences and data">
        <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
          <label className="flex items-center gap-1.5">
            Explanations
            <select className="hud-input !py-0.5 !text-[12px]" defaultValue="auto" onChange={(e) => act(call('chess.setPrefs', { explanation: e.target.value as 'auto' }), 'Saved.')}>
              <option value="auto">adapt to my level</option>
              <option value="detailed">detailed</option>
              <option value="standard">standard</option>
              <option value="concise">concise</option>
            </select>
          </label>
          <span className="text-faint">Currently: {p.explanation}</span>
          <button className="ml-auto flex items-center gap-1 text-[11.5px] text-muted hover:text-crimson" onClick={() => confirm('Delete ALL Chess Academy records — games, analyses, progress, ratings, repertoire and library? Memories stay in the Memory panel. This cannot be undone.') && act(call('chess.resetAll'), 'Chess Academy data deleted.').then(reloadP)}>
            <Trash2 size={12} /> Delete all chess data
          </button>
        </div>
      </Section>
    </div>
  )
}

function Availability({ values, onSaved }: { values: number[]; onSaved: () => void }) {
  const [v, setV] = useState(values)
  return (
    <Section title="Training availability (minutes per day)">
      <div className="grid grid-cols-7 gap-1">
        {DAYS.map((d, i) => (
          <label key={d} className="text-center text-[11px] text-faint">
            {d}
            <input type="number" min={0} max={600} step={5} className="hud-input mt-0.5 w-full !px-1 !py-1 text-center !text-[12px]" value={v[i]} onChange={(e) => setV(v.map((x, j) => (j === i ? Number(e.target.value) : x)))} />
          </label>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-faint">The daily plan suggests activities for this much time. It is never a fixed schedule — 0 means a rest day.</p>
      <button className="hud-btn mt-2 !text-[11px]" onClick={() => act(call('chess.setPrefs', { availability: v }), 'Availability saved.').then(onSaved)}>Save</button>
    </Section>
  )
}

function Goals({ goals, tracking, goalId, onChange }: { goals: { id: number; name: string; status: string; targetDate: string | null; progress: number; metric: { current: number; target: number; unit: string } | null }[]; tracking: boolean; goalId: number | null; onChange: () => void }) {
  const [f, setF] = useState({ name: '', targetDate: '', skill: '' as '' | 'overall' | (typeof SKILLS)[number], target: '' })
  const create = async () => {
    const r = await act(call('chess.createGoal', { name: f.name, targetDate: f.targetDate || null, kind: f.targetDate && Date.parse(f.targetDate) - Date.now() < 60 * 86_400_000 ? 'short' : 'long', metric: f.skill && f.target ? { skill: f.skill, target: Number(f.target) } : null }), 'Goal created in Performance Intelligence.')
    if (r) {
      setF({ name: '', targetDate: '', skill: '', target: '' })
      onChange()
    }
  }
  return (
    <Section title="Learning goals (Performance Intelligence)" right={<button className="text-[11px] text-muted hover:text-accent" onClick={() => useStore.setState({ centerView: 'performance', performanceFocus: 'goals' })}>Open goals</button>}>
      <label className="flex items-center gap-1.5 text-[12.5px]">
        <input type="checkbox" checked={tracking} onChange={(e) => act(call('chess.setTracking', e.target.checked, goalId)).then(onChange)} />
        Log chess training time to {goals.find((g) => g.id === goalId)?.name ?? 'a chess goal'} in Performance Intelligence
      </label>
      <div className="mt-2">
        {goals.map((g) => (
          <div key={g.id} className="flex items-center gap-2 border-b border-white/5 py-1 text-[12.5px] last:border-0">
            <Target size={12} className="text-accent" />
            <span className="flex-1">{g.name}</span>
            <span className="text-faint">{g.metric ? `${g.metric.current}/${g.metric.target}` : `${g.progress}%`}{g.targetDate ? ` · by ${g.targetDate}` : ''} · {g.status}</span>
          </div>
        ))}
        {!goals.length && <p className="text-[12px] text-muted">No chess goals yet. Goals live in Performance Intelligence with your other goals — weekly and monthly reports include your chess training.</p>}
      </div>
      <div className="mt-2 grid gap-1.5 md:grid-cols-2">
        <input className="hud-input !py-1 !text-[12px] md:col-span-2" placeholder="New goal, e.g. Master basic endgames" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input type="date" className="hud-input !py-1 !text-[12px]" value={f.targetDate} onChange={(e) => setF({ ...f, targetDate: e.target.value })} aria-label="Target date" />
        <div className="flex gap-1">
          <select className="hud-input w-full !py-1 !text-[12px]" value={f.skill} onChange={(e) => setF({ ...f, skill: e.target.value as typeof f.skill })} aria-label="Rating target">
            <option value="">No rating target</option>
            <option value="overall">Overall</option>
            {SKILLS.map((s) => <option key={s} value={s}>{SKILL_LABEL[s]}</option>)}
          </select>
          {f.skill && <input className="hud-input w-20 !py-1 !text-[12px]" placeholder="target" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} />}
        </div>
      </div>
      <button className="hud-btn mt-2 !text-[11px]" onClick={create} disabled={f.name.trim().length < 3}>Create goal</button>
    </Section>
  )
}

function RatingChart({ st }: { st: ChessStats }) {
  const [hover, setHover] = useState<string | null>(null)
  const byS = SKILLS.map((s) => ({ s, pts: st.ratingHistory.filter((r) => r.skill === s) })).filter((x) => x.pts.length)
  if (!byS.length) return <p className="text-[12.5px] text-muted">No history yet — ratings appear as you train.</p>
  const all = st.ratingHistory
  const t0 = Date.parse(all[0].at)
  const t1 = Math.max(t0 + 1, Date.parse(all[all.length - 1].at))
  const lo = Math.min(...all.map((r) => r.rating)) - 30
  const hi = Math.max(...all.map((r) => r.rating)) + 30
  const W = 560
  const H = 150
  const x = (iso: string) => ((Date.parse(iso) - t0) / (t1 - t0)) * (W - 40) + 30
  const y = (r: number) => H - 14 - ((r - lo) / (hi - lo)) * (H - 24)
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Skill rating history">
        {[lo + 30, (lo + hi) / 2, hi - 30].map((v) => (
          <g key={v}>
            <line x1={30} x2={W} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.06)" />
            <text x={0} y={y(v) + 3} fontSize="9" fill="#7d93a6">{Math.round(v)}</text>
          </g>
        ))}
        {byS.map(({ s, pts }) => (
          <polyline key={s} points={pts.map((p) => `${x(p.at)},${y(p.rating)}`).join(' ')} fill="none" stroke={SK_COLOR[SKILLS.indexOf(s)]} strokeWidth={hover === s ? 2.6 : 1.8} opacity={hover && hover !== s ? 0.25 : 1} />
        ))}
      </svg>
      <div className="flex flex-wrap gap-2">
        {byS.map(({ s, pts }) => (
          <button key={s} onMouseEnter={() => setHover(s)} onMouseLeave={() => setHover(null)} className="flex items-center gap-1 text-[11px] text-muted">
            <span className="h-0.5 w-3" style={{ background: SK_COLOR[SKILLS.indexOf(s)] }} /> {SKILL_LABEL[s]} {pts[pts.length - 1].rating}
          </button>
        ))}
      </div>
    </div>
  )
}

function Heat({ st }: { st: ChessStats }) {
  const map = new Map(st.days.map((d) => [d.date, d]))
  const cells = []
  const today = new Date()
  for (let i = 89; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86_400_000)
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const v = map.get(k)
    const m = v?.minutes ?? 0
    cells.push(<div key={k} title={`${k}: ${m} min, ${v?.puzzles ?? 0} puzzles, ${v?.lessons ?? 0} lessons, ${v?.games ?? 0} games`} className="aspect-square rounded-[2px]" style={{ background: m ? `rgba(var(--accent-rgb), ${Math.min(1, 0.2 + m / 60)})` : 'rgba(255,255,255,0.05)' }} />)
  }
  return (
    <div>
      <div className="grid grid-cols-[repeat(18,minmax(0,1fr))] gap-[3px]">{cells}</div>
      <p className="mt-2 text-[11px] text-faint">Measured from your actual activity: actions less than 10 minutes apart form one session.</p>
    </div>
  )
}
