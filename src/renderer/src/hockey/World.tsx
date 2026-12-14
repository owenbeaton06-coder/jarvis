// Hockey World Map and Hockey University. The map draws the public-domain Natural Earth land mask JARVIS
// already ships, with a marker at each country's capital sized by the players born there; clicking a country
// opens its hockey ecosystem (leagues, clubs, players). Movement between countries is listed from career
// records. The University teaches with short lessons, rink diagrams and knowledge checks, and tracks progress.
import { useMemo, useState } from 'react'
import { CheckCircle2, Circle } from 'lucide-react'
import { flag } from '@shared/hockeyLeagues'
import { LAND_BITS, LAND_H, LAND_W } from '../hud/landmask'
import { errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Btn, Empty, Logo, Panel, Pill, Tabs, useHk, hk, type R } from './kit'

function landCells(): [number, number][] {
  const bytes = Uint8Array.from(atob(LAND_BITS), (c) => c.charCodeAt(0))
  const out: [number, number][] = []
  for (let y = 0; y < LAND_H; y += 2)
    for (let x = 0; x < LAND_W; x += 2) {
      const i = y * LAND_W + x
      if (bytes[i >> 3] & (1 << (i & 7))) out.push([x, y])
    }
  return out
}

export function WorldMap({ openPlayer, openLeague }: { openPlayer: (id: number) => void; openLeague: (id: string) => void }) {
  const w = useHk('hockey.world')
  const [sel, setSel] = useState<string | null>(null)
  const c = useHk('hockey.country', [sel ?? 'CA'], [sel])
  const land = useMemo(landCells, [])
  if (!w.data) return null
  const countries = (w.data.countries as R[]).filter((x) => x.latlon)
  const max = Math.max(...countries.map((x) => x.players), 1)
  // Equirectangular: x = lon + 180, y = 90 − lat (1 unit = 1°); crop to the northern hockey world.
  const vb = { x: 0, y: 10, w: 360, h: 120 }
  return (
    <div className="space-y-3" data-testid="hockey-world">
      <Panel title="Hockey world" right="markers at national capitals · size = players born there">
        <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} className="w-full rounded-sm bg-[#071320]" role="img" aria-label="World map of hockey countries">
          {land.map(([x, y], i) => (
            <rect key={i} x={x} y={y} width={1.4} height={1.4} fill="#1c3150" />
          ))}
          {countries.map((x) => {
            const [lat, lon] = x.latlon as [number, number]
            const r = 0.8 + 5 * Math.sqrt(x.players / max)
            return (
              <g key={x.code} onClick={() => setSel(x.code)} className="cursor-pointer" data-testid={`hockey-country-${x.code}`}>
                <title>{`${x.name}: ${x.players} players, ${x.nhl} on NHL rosters, ${x.prospects} prospects; leagues: ${(x.leagues as string[]).join(', ') || '—'}`}</title>
                <circle cx={lon + 180} cy={90 - lat} r={r} fill={sel === x.code ? '#4dffb8' : '#8fd3ff'} fillOpacity={0.55} stroke="#e9f4ff" strokeWidth={0.2} />
              </g>
            )
          })}
        </svg>
        <p className="mt-1 text-[10.5px] text-faint">{w.data.note} Land outline: Natural Earth (public domain).</p>
      </Panel>
      <div className="grid gap-3 xl:grid-cols-[1fr_1.2fr]">
        <Panel title="Player movement between countries" right="club-to-club moves in career records">
          {(w.data.flows as R[]).length ? (
            (w.data.flows as R[]).slice(0, 15).map((f) => (
              <div key={`${f.from}${f.to}`} className="flex items-center gap-2 text-[11.5px]">
                <span className="w-56 truncate">
                  {f.from === 'NA' ? '🌎' : flag(f.from)} {f.fromName} → {f.to === 'NA' ? '🌎' : flag(f.to)} {f.toName}
                </span>
                <span className="h-1.5 flex-1 rounded-full bg-white/[0.06]">
                  <span className="block h-1.5 rounded-full bg-[#8fd3ff]" style={{ width: `${(f.n / (w.data!.flows as R[])[0].n) * 100}%` }} />
                </span>
                <span className="w-10 text-right tabular-nums text-ink">{f.n}</span>
              </div>
            ))
          ) : (
            <p className="text-[12px] text-faint">Movement appears as player careers load.</p>
          )}
        </Panel>
        <Panel title={sel && c.data ? `${flag(sel)} ${c.data.name}` : 'Choose a country on the map'} testid="hockey-country">
          {sel && c.data ? (
            <div className="space-y-2 text-[11.5px]">
              <div className="flex flex-wrap gap-1.5">
                {(c.data.leagues as R[]).map((l) => (
                  <button key={l.id} className="inline-flex items-center gap-1 rounded-sm border border-white/10 px-1.5 py-0.5 hover:border-[#8fd3ff]/40" onClick={() => openLeague(l.id)}>
                    <Logo src={l.logo} name={l.name} size={14} /> {l.short}
                  </button>
                ))}
                {!(c.data.leagues as R[]).length && <span className="text-faint">No league in the registry.</span>}
              </div>
              {(c.data.clubs as R[]).length > 0 && (
                <div className="text-muted">
                  Clubs:{' '}
                  {(c.data.clubs as R[])
                    .slice(0, 30)
                    .map((x) => x.name)
                    .join(', ')}
                </div>
              )}
              <div>
                <div className="text-[10px] tracking-wider text-faint uppercase">Players born here ({(c.data.players as R[]).length})</div>
                <div className="grid gap-x-3 md:grid-cols-2">
                  {(c.data.players as R[]).slice(0, 40).map((p) => (
                    <button key={p.id} className="truncate text-left hover:text-accent" onClick={() => openPlayer(p.id)}>
                      {p.name} <span className="text-faint">{p.team ?? (p.org ? `${p.org} prospect` : '')}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-[12px] text-faint">Click a marker.</p>
          )}
        </Panel>
      </div>
    </div>
  )
}

// ================================================================ University
export function University({ openTactic }: { openTactic: (id: string) => void }) {
  const u = useHk('hockey.university')
  const [lesson, setLesson] = useState<string | null>(null)
  if (!u.data) return null
  if (lesson) return <LessonView id={lesson} back={() => (setLesson(null), u.reload())} openTactic={openTactic} />
  const d = u.data
  return (
    <div className="space-y-3" data-testid="hockey-university">
      <Panel title="Hockey University" right={`${d.completed} of ${d.total} lessons · level: ${d.level}`}>
        {d.next ? (
          <div className="flex items-center gap-2 text-[12px]">
            <span className="text-muted">Recommended next:</span> <span className="text-ink">{d.next.title}</span>
            <Btn primary onClick={() => setLesson(d.next.id)} testid="hockey-next-lesson">
              Start
            </Btn>
          </div>
        ) : (
          <p className="text-[12px] text-[#4dffb8]">Every lesson completed.</p>
        )}
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        {(d.courses as R[]).map((c) => (
          <Panel key={c.id} title={c.title} right={<Pill tone={c.level === 1 ? 'good' : c.level === 2 ? 'accent' : 'violet'}>{c.levelLabel}</Pill>}>
            <p className="mb-1.5 text-[11.5px] text-muted">{c.about}</p>
            {(c.lessons as R[]).map((l) => (
              <button key={l.id} className="flex w-full items-center gap-2 py-0.5 text-left text-[11.5px] hover:text-accent" onClick={() => setLesson(l.id)}>
                {l.done ? <CheckCircle2 size={12} className="text-[#4dffb8]" /> : <Circle size={12} className="text-faint" />}
                {l.title}
                {l.score !== null && <span className="ml-auto text-faint">best {Math.round(l.score * 100)}%</span>}
              </button>
            ))}
          </Panel>
        ))}
      </div>
    </div>
  )
}

function LessonView({ id, back, openTactic }: { id: string; back: () => void; openTactic: (id: string) => void }) {
  const l = useHk('hockey.lesson', [id], [id])
  const [answers, setAnswers] = useState<number[]>([])
  const [result, setResult] = useState<R | null>(null)
  if (l.error) return <Empty>{l.error}</Empty>
  if (!l.data) return null
  const d = l.data
  return (
    <div className="space-y-3" data-testid="hockey-lesson">
      <button className="text-[11.5px] text-accent hover:underline" onClick={back}>
        ← All courses
      </button>
      <Panel title={d.title}>
        <div className="space-y-2 text-[12.5px] leading-relaxed text-ink">
          {(d.body as string[]).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        <div className="mt-2 flex gap-2 text-[11.5px]">
          {d.tactic && <Btn onClick={() => openTactic(d.tactic)}>See the rink diagram</Btn>}
          {d.tryIt && <span className="self-center text-faint">Try it on real data: {d.tryIt}</span>}
        </div>
      </Panel>
      <Panel title="Knowledge check">
        {(d.quiz as R[]).map((q, i) => (
          <fieldset key={i} className="mb-2 text-[12px]">
            <legend className="mb-0.5 text-ink">
              {i + 1}. {q.q}
            </legend>
            {(q.options as string[]).map((o, j) => (
              <label key={j} className="mr-3 inline-flex items-center gap-1 text-muted">
                <input type="radio" name={`q${i}`} checked={answers[i] === j} onChange={() => setAnswers((a) => Object.assign([...a], { [i]: j }))} /> {o}
              </label>
            ))}
            {result && (
              <div className={`text-[11px] ${(result.results as R[])[i].correct ? 'text-[#4dffb8]' : 'text-amber'}`}>
                {(result.results as R[])[i].correct ? 'Correct.' : `Answer: ${(result.results as R[])[i].answer}.`} {(result.results as R[])[i].why}
              </div>
            )}
          </fieldset>
        ))}
        <div className="flex items-center gap-2">
          <Btn
            primary
            disabled={answers.filter((x) => x !== undefined).length < (d.quiz as R[]).length}
            onClick={() => void hk('hockey.submitQuiz', id, answers).then(setResult, (e) => toast(errText(e), 'error'))}
            testid="hockey-quiz-submit"
          >
            Check answers
          </Btn>
          {result && (
            <span className={`text-[12px] ${result.passed ? 'text-[#4dffb8]' : 'text-amber'}`}>
              {Math.round(result.score * 100)}% — {result.passed ? 'lesson complete' : 'two of three needed to complete'}
            </span>
          )}
        </div>
      </Panel>
    </div>
  )
}
