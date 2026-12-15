// Hockey Intelligence 3.0 — analytics views: goaltending, Player DNA and comparisons (style, historical
// comparables, league translation, chemistry, shot map, teammates), regression flags, the translation
// table, the aging curve, all-time leaders and draft history. Every view states its method and limits.
import { useState } from 'react'
import { seasonLabel } from '@shared/hockey'
import { LineChart, SERIES } from '../finance/charts'
import { Bar, Empty, f2, Headshot, hk, Label, Panel, Pill, Tabs, Td, Th, useHk, when, type R } from './kit'

const pct3 = (v: unknown) => (v === null || v === undefined ? '—' : Number(v).toFixed(3))
const tone = (p: number) => (p >= 80 ? '#4dffb8' : p >= 60 ? '#8fd3ff' : p >= 40 ? '#9fb3c8' : '#ffb454')

// ---------------------------------------------------------------- goaltending
export function GoaliesView({ openPlayer }: { openPlayer: (id: number) => void }) {
  const g = useHk('hockey.goalies')
  if (g.error) return <Empty>{g.error}</Empty>
  if (!g.data) return null
  const rows = g.data.rows as R[]
  const max = Math.max(...rows.map((r) => Math.abs(Number(r.gsax ?? 0))), 1)
  return (
    <div className="space-y-3" data-testid="hockey-goalies">
      <Panel title={`Goaltending ${g.data.season ? seasonLabel(g.data.season) : ''}`} right={<Label kind="stat" />}>
        {rows.length ? (
          <table className="w-full text-[11.5px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th>#</Th>
                <Th>Goalie</Th>
                <Th right>GP</Th>
                <Th right>Shots</Th>
                <Th right>SV%</Th>
                <Th>Goals saved above expected</Th>
                <Th right>GSAx/60</Th>
                <Th right>HD SV%</Th>
                <Th right>MD SV%</Th>
                <Th right>LD SV%</Th>
                <Th right>Rebound ctl.</Th>
                <Th right>Workload</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className="border-t border-white/5 hover:bg-white/[0.03]">
                  <Td className="text-faint">{i + 1}</Td>
                  <Td>
                    <button className="flex items-center gap-1.5 hover:text-accent" onClick={() => openPlayer(r.id)}>
                      <Headshot src={r.headshot} name={r.name} size={22} /> {r.name} <span className="text-faint">{r.team}</span>
                    </button>
                  </Td>
                  <Td right>{r.gp}</Td>
                  <Td right>{r.shots}</Td>
                  <Td right>{pct3(r.svPct)}</Td>
                  <Td>
                    <span className="inline-flex items-center gap-1.5">
                      <Bar value={Math.abs(Number(r.gsax ?? 0))} max={max} tone={Number(r.gsax) >= 0 ? '#4dffb8' : '#ff6b81'} />
                      <span className={Number(r.gsax) >= 0 ? 'text-[#4dffb8]' : 'text-crimson'}>{f2(r.gsax, 1)}</span>
                    </span>
                  </Td>
                  <Td right>{f2(r.gsax60)}</Td>
                  <Td right>{pct3(r.hdSvPct)}</Td>
                  <Td right>{pct3(r.mdSvPct)}</Td>
                  <Td right>{pct3(r.ldSvPct)}</Td>
                  <Td right>{f2(r.reboundControl)}</Td>
                  <Td right>{r.workload !== null ? `${Math.round(r.workload * 100)}%` : '—'}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>{g.data.note}</Empty>
        )}
        <p className="mt-1.5 text-[10.5px] text-faint">{g.data.method}</p>
      </Panel>
    </div>
  )
}

/** A goalie's own panel on his profile. */
export function GoaliePanel({ id }: { id: number }) {
  const g = useHk('hockey.goalie', [id], [id])
  if (!g.data || !(g.data.seasons as R[]).length) return null
  return (
    <Panel title="Goaltending (MoneyPuck)" right={g.data.ranks ? `GSAx rank ${g.data.ranks.gsax} of ${g.data.ranks.of}` : ''} testid="hockey-goalie-panel">
      <table className="w-full text-[11.5px]">
        <thead className="text-[10px] tracking-wider text-faint uppercase">
          <tr>
            <Th>Season</Th>
            <Th>Situation</Th>
            <Th right>GP</Th>
            <Th right>SV%</Th>
            <Th right>GSAx</Th>
            <Th right>HD SV%</Th>
            <Th right>Rebound ctl.</Th>
          </tr>
        </thead>
        <tbody>
          {(g.data.seasons as R[]).map((s, i) => (
            <tr key={i} className="border-t border-white/5">
              <Td>{seasonLabel(s.season)}</Td>
              <Td>{s.situation}</Td>
              <Td right>{s.gp}</Td>
              <Td right>{pct3(s.svPct)}</Td>
              <Td right>{f2(s.gsax, 1)}</Td>
              <Td right>{pct3(s.hdSvPct)}</Td>
              <Td right>{f2(s.reboundControl)}</Td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1.5 text-[10.5px] text-faint">{g.data.method}</p>
    </Panel>
  )
}

// ---------------------------------------------------------------- style and comparisons (profile tab)
export function StyleTab({ id, openPlayer }: { id: number; openPlayer: (id: number) => void }) {
  const dna = useHk('hockey.dna', [id], [id])
  const comp = useHk('hockey.comparables', [id], [id])
  const tr = useHk('hockey.translate', [id], [id])
  const chem = useHk('hockey.chemistry', [id], [id])
  const mates = useHk('hockey.teammates', [id], [id])
  const d = dna.data
  return (
    <div className="space-y-3" data-testid="hockey-style">
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Player DNA" right={d?.kind === 'tracking' ? `percentiles · ${d.season ? seasonLabel(d.season) : ''}` : 'box score'} testid="hockey-dna">
          {d?.traits ? (
            <div className="space-y-1">
              {(d.traits as R[]).map((t) => (
                <div key={t.id} className="flex items-center gap-2 text-[11.5px]" title={t.about}>
                  <span className="w-40 shrink-0 text-muted">{t.label}</span>
                  <span className="h-2 flex-1 rounded-full bg-white/[0.06]">
                    <span className="block h-2 rounded-full" style={{ width: `${Math.max(3, t.pct)}%`, background: tone(t.pct) }} />
                  </span>
                  <span className="w-8 text-right tabular-nums text-ink">{t.pct}</span>
                </div>
              ))}
            </div>
          ) : d?.basic ? (
            <div className="space-y-1 text-[11.5px]">
              {(d.basic.traits as R[]).map((t) => (
                <div key={t.label} className="flex items-center gap-2">
                  <span className="w-56 shrink-0 text-muted">{t.label}</span>
                  <span className="h-2 flex-1 rounded-full bg-white/[0.06]">
                    <span className="block h-2 rounded-full" style={{ width: `${Math.max(3, t.pct)}%`, background: tone(t.pct) }} />
                  </span>
                  <span className="w-16 text-right tabular-nums text-ink">{t.value}</span>
                </div>
              ))}
              <p className="text-[10.5px] text-faint">{d.basic.note}</p>
            </div>
          ) : (
            <p className="text-[12px] text-faint">{d?.note ?? '…'}</p>
          )}
          {d?.note && d.traits && <p className="mt-1.5 text-[10.5px] text-faint">{d.note}</p>}
        </Panel>
        <Panel title="Similar playing style" right="this season">
          {(d?.similar as R[] | undefined)?.length ? (
            <table className="w-full text-[11.5px]" data-testid="hockey-similar">
              <tbody>
                {(d!.similar as R[]).map((s) => (
                  <tr key={s.id} className="border-t border-white/5 align-top first:border-0">
                    <Td>
                      <button className="hover:text-accent" onClick={() => openPlayer(s.id)}>
                        {s.name}
                      </button>
                    </Td>
                    <Td right className="text-ink">
                      {s.similarity}%
                    </Td>
                    <Td className="text-[10.5px] text-muted">
                      {(s.shared as string[]).length ? `Shared: ${(s.shared as string[]).join(', ')}` : ''}
                      {(s.differences as string[]).length ? <span className="block text-faint">Differs: {(s.differences as string[]).join('; ')}</span> : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[12px] text-faint">Style similarity needs 200+ NHL minutes this season.</p>
          )}
        </Panel>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Historical comparables" right="same league, similar age and rate" testid="hockey-comparables">
          {comp.data?.summary ? (
            <>
              <p className="text-[12px] text-ink">
                {comp.data.base.league} {seasonLabel(comp.data.base.season)} at {comp.data.base.age}: {f2(comp.data.base.ppg)} P/GP. Of {comp.data.summary.n} similar seasons,{' '}
                <b>{Math.round(comp.data.summary.reached82 * 100)}%</b> reached 82 NHL games and <b>{Math.round(comp.data.summary.reached200 * 100)}%</b> reached 200.
              </p>
              <table className="mt-1.5 w-full text-[11.5px]">
                <tbody>
                  {(comp.data.rows as R[]).map((r) => (
                    <tr key={`${r.id}-${r.season}`} className="border-t border-white/5">
                      <Td>
                        <button className="hover:text-accent" onClick={() => openPlayer(r.id)}>
                          {r.name}
                        </button>
                      </Td>
                      <Td className="text-faint">
                        {seasonLabel(r.season)} · {r.age}
                      </Td>
                      <Td right>{f2(r.ppg)} P/GP</Td>
                      <Td right className="text-ink">
                        {r.nhlGp} NHL GP
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}
          <p className="mt-1.5 text-[10.5px] text-faint">{comp.data?.note}</p>
        </Panel>
        <Panel title="League translation" right="next-season NHL equivalent" testid="hockey-translation">
          {tr.data ? (
            <div className="text-[12px]">
              <div className="text-muted">
                From {tr.data.from.league} {seasonLabel(tr.data.from.season)}: {f2(tr.data.from.ppg)} P/GP in {tr.data.from.gp} GP{tr.data.from.age ? ` at ${tr.data.from.age}` : ''}
              </div>
              {tr.data.empirical ? (
                <div className="mt-1.5 flex items-end gap-4">
                  <div>
                    <div className="text-[10px] tracking-wider text-faint uppercase">NHL points per 82</div>
                    <div className="font-display text-[22px] text-ink tabular-nums">
                      {tr.data.empirical.low.toFixed(0)}–{tr.data.empirical.high.toFixed(0)}
                    </div>
                    <div className="text-[10.5px] text-faint">
                      mid {tr.data.empirical.mid.toFixed(0)}
                      {tr.data.empirical.ageAdjusted ? ' (age band)' : ''} · {tr.data.empirical.n} past jumps
                    </div>
                  </div>
                  <Pill tone={tr.data.confidence === 'moderate' ? 'accent' : 'warn'}>confidence: {tr.data.confidence}</Pill>
                  {tr.data.nhle !== null && <span className="text-[11px] text-muted">NHLe estimate {tr.data.nhle.toFixed(0)}</span>}
                </div>
              ) : (
                <p className="mt-1 text-faint">Too few past jumps from this league in the database for an empirical range.</p>
              )}
              <p className="mt-1.5 text-[10.5px] text-faint">{tr.data.note}</p>
            </div>
          ) : (
            <p className="text-[12px] text-faint">No non-NHL season of 15+ games to translate.</p>
          )}
        </Panel>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <ShotMapPanel id={id} />
        <Panel title="Line chemistry (5v5)" right={chem.data?.own !== null && chem.data?.own !== undefined ? `his on-ice xGF% ${(chem.data.own * 100).toFixed(1)}%` : ''}>
          {(chem.data?.combos as R[] | undefined)?.length ? (
            <table className="w-full text-[11.5px]" data-testid="hockey-chemistry">
              <tbody>
                {(chem.data!.combos as R[]).map((c, i) => (
                  <tr key={i} className="border-t border-white/5 first:border-0">
                    <Td>{c.names}</Td>
                    <Td className="text-faint">{c.kind}</Td>
                    <Td right>{c.minutes.toFixed(0)} min</Td>
                    <Td right>{c.xgfPct !== null ? `${(c.xgfPct * 100).toFixed(1)}%` : '—'}</Td>
                    <Td right className={c.delta === null ? '' : c.delta >= 0 ? 'text-[#4dffb8]' : 'text-amber'}>
                      {c.delta !== null ? `${c.delta >= 0 ? '+' : ''}${(c.delta * 100).toFixed(1)}` : ''}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[12px] text-faint">No 5v5 combination with 30+ minutes this season.</p>
          )}
          {chem.data?.note && <p className="mt-1.5 text-[10.5px] text-faint">{chem.data.note}</p>}
        </Panel>
      </div>
      <Panel title={`Teammates (${mates.data?.total ?? 0})`} right="from career records">
        {(mates.data?.teammates as R[] | undefined)?.length ? (
          <div className="grid gap-x-4 gap-y-0.5 text-[11.5px] md:grid-cols-2 xl:grid-cols-3" data-testid="hockey-teammates">
            {(mates.data!.teammates as R[]).slice(0, 36).map((t) => (
              <button key={t.id} className="truncate text-left hover:text-accent" onClick={() => openPlayer(t.id)} title={t.together}>
                {t.name}{' '}
                <span className="text-faint">
                  · {t.seasons} season{t.seasons === 1 ? '' : 's'}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[12px] text-faint">No teammates in the database yet.</p>
        )}
        <p className="mt-1.5 text-[10.5px] text-faint">{mates.data?.note}</p>
      </Panel>
    </div>
  )
}

/** Half-rink shot map (attacking right; net at x = 89 ft). */
export function ShotMapPanel({ id, against = false }: { id: number; against?: boolean }) {
  const m = useHk('hockey.shotMap', [id, against], [id, against])
  const W = 75
  const H = 85
  const sx = (x: number) => x - 25
  const sy = (y: number) => 42.5 - y
  return (
    <Panel title={against ? 'Shots faced' : 'Shot map'} right={m.data?.summary ? `${m.data.games} game(s)` : ''} testid="hockey-shotmap">
      {m.loading && !m.data ? (
        <p className="text-[12px] text-faint">Reading recent play-by-play…</p>
      ) : m.data?.summary ? (
        <div className="flex flex-wrap gap-3">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-[230px] rounded-sm bg-[#0b1626]" role="img" aria-label={`Shot map: ${m.data.summary.attempts} attempts, ${m.data.summary.goals} goals`}>
            <rect x="0" y="0" width={W} height={H} fill="none" stroke="#2a3b52" strokeWidth="0.6" rx="6" />
            <line x1="0" y1="0" x2="0" y2={H} stroke="#3b6fb6" strokeWidth="1" />
            <line x1={sx(89)} y1="4" x2={sx(89)} y2={H - 4} stroke="#b33a3a" strokeWidth="0.5" />
            <path d={`M ${sx(89)} ${sy(4)} A 6 6 0 0 0 ${sx(89)} ${sy(-4)}`} fill="#3b6fb61f" stroke="#3b6fb6" strokeWidth="0.4" />
            {[22, -22].map((y) => (
              <circle key={y} cx={sx(69)} cy={sy(y)} r="15" fill="none" stroke="#b33a3a55" strokeWidth="0.4" />
            ))}
            {(m.data.shots as R[]).map((s, i) => (
              <circle
                key={i}
                cx={sx(Math.max(25, Math.min(100, s.x)))}
                cy={sy(Math.max(-42, Math.min(42, s.y)))}
                r={s.kind === 'goal' ? 1.8 : 1.2}
                fill={s.kind === 'goal' ? '#4dffb8' : 'none'}
                stroke={s.kind === 'goal' ? '#4dffb8' : s.kind === 'shot' ? '#8fd3ff' : '#5c6f86'}
                strokeWidth="0.5"
                opacity={s.kind === 'miss' ? 0.6 : 0.95}
              />
            ))}
          </svg>
          <div className="min-w-[180px] flex-1 text-[11.5px]">
            <div>
              {m.data.summary.attempts} attempts · {m.data.summary.onNet} on net · <span className="text-[#4dffb8]">{m.data.summary.goals} goals</span>
            </div>
            <div className="text-muted">
              Average distance {m.data.summary.avgDistance.toFixed(0)} ft · slot {Math.round(m.data.summary.slotShare * 100)}% of attempts ({m.data.summary.slotGoals} goals)
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {(m.data.summary.byType as R[]).map((t) => (
                <Pill key={t.type}>
                  {t.type} {t.n}
                  {t.g ? ` (${t.g} G)` : ''}
                </Pill>
              ))}
            </div>
            <div className="mt-1 text-[10px] text-faint">● goal · ○ on net · faint ○ missed</div>
          </div>
        </div>
      ) : (
        <p className="text-[12px] text-faint">No shots stored for him yet (NHL play-by-play of his team’s recent games loads on demand).</p>
      )}
      {m.data?.note && <p className="mt-1.5 text-[10.5px] text-faint">{m.data.note}</p>}
    </Panel>
  )
}

// ---------------------------------------------------------------- analytics lab panels
export function AnalyticsLab({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [tab, setTab] = useState<'xgar' | 'regression' | 'translation' | 'aging'>('xgar')
  return (
    <div className="space-y-3" data-testid="hockey-lab">
      <Tabs
        tabs={[
          { id: 'xgar', label: 'Value above replacement' },
          { id: 'regression', label: 'Regression flags' },
          { id: 'translation', label: 'League translation' },
          { id: 'aging', label: 'Aging curve' }
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'xgar' && <Xgar openPlayer={openPlayer} />}
      {tab === 'regression' && <Regression openPlayer={openPlayer} />}
      {tab === 'translation' && <TranslationTable />}
      {tab === 'aging' && <Aging />}
    </div>
  )
}
function Regression({ openPlayer }: { openPlayer: (id: number) => void }) {
  const r = useHk('hockey.regression')
  if (!r.data) return null
  return (
    <Panel title="Likely to move back toward typical" right={<Label kind="stat" />} testid="hockey-regression">
      {(r.data.players as R[]).length ? (
        <table className="w-full text-[11.5px]">
          <tbody>
            {(r.data.players as R[]).map((p, i) => (
              <tr key={i} className="border-t border-white/5 first:border-0">
                <Td>
                  <button className="hover:text-accent" onClick={() => openPlayer(p.id)}>
                    {p.name}
                  </button>{' '}
                  <span className="text-faint">{p.team}</span>
                </Td>
                <Td>{p.flag}</Td>
                <Td>{p.direction === 'down' ? <Pill tone="warn">likely to cool</Pill> : <Pill tone="good">likely to heat up</Pill>}</Td>
                <Td className="text-muted">{p.evidence}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[12px] text-faint">No flags (or no MoneyPuck data yet).</p>
      )}
      {(r.data.teams as R[])?.length ? <p className="mt-2 text-[11.5px] text-muted">Teams with extreme 5v5 PDO: {(r.data.teams as R[]).map((t) => `${t.team} ${f2(t.pdo, 1)}`).join(', ')}</p> : null}
      <p className="mt-1.5 text-[10.5px] text-faint">{r.data.method}</p>
    </Panel>
  )
}
function TranslationTable() {
  const t = useHk('hockey.translationTable')
  const rows = (t.data as unknown as R[]) ?? []
  return (
    <Panel title="How production translated to the NHL" right="players in the database who made the jump" testid="hockey-translation-table">
      {rows.length ? (
        <table className="w-full text-[11.5px]">
          <thead className="text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <Th>From league</Th>
              <Th right>Jumps</Th>
              <Th right>Middle half (NHL ÷ league P/GP)</Th>
              <Th right>Median</Th>
              <Th right>Under 21</Th>
              <Th right>21–23</Th>
              <Th right>24+</Th>
              <Th right>Published NHLe</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.league} className="border-t border-white/5">
                <Td className="text-ink">{r.name}</Td>
                <Td right>{r.n}</Td>
                <Td right>
                  {f2(r.p25)}–{f2(r.p75)}
                </Td>
                <Td right className="text-ink">
                  {f2(r.median)}
                </Td>
                <Td right>{r.byAge.under21.n >= 5 ? f2(r.byAge.under21.median) : '—'}</Td>
                <Td right>{r.byAge.age21to23.n >= 5 ? f2(r.byAge.age21to23.median) : '—'}</Td>
                <Td right>{r.byAge.age24plus.n >= 5 ? f2(r.byAge.age24plus.median) : '—'}</Td>
                <Td right className="text-faint">
                  {r.nhle ?? '—'}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty>Not enough career records yet (they load with player profiles).</Empty>
      )}
      <p className="mt-1.5 text-[10.5px] text-faint">
        Ratio of NHL points per game in the next season to points per game in the league, for players with 20+ games in both. Only players who made the jump are counted; age bands need 5+ players.
      </p>
    </Panel>
  )
}
function Aging() {
  const a = useHk('hockey.agingCurve')
  if (!a.data) return null
  const curve = a.data.curve as R[]
  let cum = 0
  const pts = curve.map((c) => ({ x: c.age + 1, y: (cum += c.delta) }))
  return (
    <Panel title="Aging curve" right={`${a.data.players} NHL careers`} testid="hockey-aging">
      {pts.length >= 2 ? (
        <LineChart
          title="Cumulative change in NHL points per game by age"
          series={[{ id: 'age', label: 'Change from age ' + (curve[0]?.age ?? ''), color: SERIES[0], points: pts }]}
          formatX={(x) => String(x)}
          formatY={(y) => (y >= 0 ? '+' : '') + y.toFixed(2)}
          zeroBase={false}
          height={200}
        />
      ) : (
        <Empty>Not enough consecutive NHL seasons yet.</Empty>
      )}
      <p className="mt-1.5 text-[10.5px] text-faint">{a.data.note}</p>
    </Panel>
  )
}

// ---------------------------------------------------------------- history and draft
export function Leaders({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [m, setM] = useState('points')
  const l = useHk('hockey.leaders', [m], [m])
  if (!l.data) return null
  return (
    <Panel title="All-time NHL leaders" right={l.data.retrievedAt ? `as of ${when(l.data.retrievedAt)}` : ''} testid="hockey-leaders">
      <div className="mb-2 flex flex-wrap gap-1">
        {(l.data.metrics as R[]).map((x) => (
          <button
            key={x.id}
            onClick={() => setM(x.id)}
            aria-pressed={m === x.id}
            className={`rounded-sm border px-2 py-0.5 text-[11px] ${m === x.id ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}
          >
            {x.label}
          </button>
        ))}
      </div>
      {(l.data.rows as R[]).length ? (
        <table className="w-full text-[11.5px]">
          <tbody>
            {(l.data.rows as R[]).slice(0, 25).map((r) => (
              <tr key={r.rank} className="border-t border-white/5 first:border-0">
                <Td className="text-faint">{r.rank}</Td>
                <Td>
                  <button className="hover:text-accent" onClick={() => r.player_id && openPlayer(r.player_id)}>
                    {r.name}
                  </button>
                </Td>
                <Td className="text-faint">{r.position}</Td>
                <Td right className="text-ink">
                  {r.value}
                </Td>
                <Td right className="text-faint">
                  {r.gp} GP
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[12px] text-faint">Loads with the weekly research step.</p>
      )}
      <p className="mt-1.5 text-[10.5px] text-faint">{l.data.note}</p>
    </Panel>
  )
}

export function DraftHistory({ openPlayer }: { openPlayer: (id: number) => void }) {
  const h = useHk('hockey.draftHistory')
  const [year, setYear] = useState<number | null>(null)
  const c = useHk('hockey.draftClassReview', [year ?? 2015], [year])
  if (!h.data) return null
  const b = h.data.buckets as R[]
  return (
    <div className="space-y-3" data-testid="hockey-draft-history">
      <Panel title="What a pick is worth" right={`${(h.data.classes as number[]).length} mature classes`}>
        {b.some((x) => x.picks) ? (
          <table className="w-full text-[11.5px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th>Slot</Th>
                <Th right>Picks</Th>
                <Th>Reached 82 NHL GP</Th>
                <Th>Reached 200</Th>
                <Th right>Median GP</Th>
              </tr>
            </thead>
            <tbody>
              {b.map((x) => (
                <tr key={x.label} className="border-t border-white/5">
                  <Td className="text-ink">{x.label}</Td>
                  <Td right>{x.picks}</Td>
                  <Td>
                    {x.regular !== null ? (
                      <>
                        <Bar value={x.regular} max={1} /> {Math.round(x.regular * 100)}%
                      </>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td>
                    {x.established !== null ? (
                      <>
                        <Bar value={x.established} max={1} tone="#4dffb8" /> {Math.round(x.established * 100)}%
                      </>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td right>{x.medianGp ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>Draft outcomes load a few classes per research run (mature classes first).</Empty>
        )}
        <p className="mt-1.5 text-[10.5px] text-faint">{h.data.note}</p>
      </Panel>
      <Panel
        title="Class review"
        right={
          <select className="hud-input !h-6 !py-0 text-[11px]" value={year ?? ''} onChange={(e) => setYear(Number(e.target.value) || null)} aria-label="Draft class">
            <option value="">Choose a class…</option>
            {Array.from({ length: 27 }, (_, i) => 2025 - i).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        }
      >
        {year && c.data ? (
          <div className="space-y-2 text-[11.5px]">
            <p className="text-faint">{c.data.note}</p>
            {(c.data.steals as R[]).length > 0 && (
              <div>
                <span className="text-[#4dffb8]">Steals after round 1: </span>
                {(c.data.steals as R[]).map((p) => (
                  <button key={p.overall} className="mr-2 hover:text-accent" onClick={() => p.player_id && openPlayer(p.player_id)}>
                    {p.name} (#{p.overall}, {p.gp} GP)
                  </button>
                ))}
              </div>
            )}
            {(c.data.notEstablished as R[]).length > 0 && <div className="text-muted">Top-10 picks under 82 NHL games: {(c.data.notEstablished as R[]).map((p) => `${p.name} (#${p.overall})`).join(', ')}</div>}
            <div className="text-muted">Most NHL games: {(c.data.byGames as R[]).map((p) => `${p.name} (#${p.overall}, ${p.gp})`).join(', ')}</div>
          </div>
        ) : (
          <p className="text-[12px] text-faint">Choose a draft year.</p>
        )}
      </Panel>
    </div>
  )
}

/** Data quality, for the Research Activity section. */
export function QualityPanel() {
  const q = useHk('hockey.quality')
  if (!q.data) return null
  return (
    <Panel
      title="Data quality"
      right={
        <button className="text-accent hover:underline" onClick={() => void hk('hockey.scanQuality').then(q.reload)}>
          Check now
        </button>
      }
      testid="hockey-quality"
    >
      {(q.data.open as R[]).length ? (
        (q.data.open as R[]).map((i) => (
          <div key={i.id} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
            <Pill tone={i.severity >= 3 ? 'bad' : i.severity === 2 ? 'warn' : 'muted'}>{i.kind}</Pill> <span className="text-muted">{i.detail}</span>
          </div>
        ))
      ) : (
        <p className="text-[12px] text-faint">No open issues.</p>
      )}
      {(q.data.resolved as R[]).length > 0 && (
        <p className="mt-1.5 text-[10.5px] text-faint">
          Recently resolved:{' '}
          {(q.data.resolved as R[])
            .slice(0, 6)
            .map((i) => i.kind)
            .join(', ')}
        </p>
      )}
      <p className="mt-1.5 text-[10.5px] text-faint">{q.data.policy}</p>
    </Panel>
  )
}

/** A team's most-used 5v5 forward lines and defence pairings (MoneyPuck). */
export function TeamLines({ team }: { team: string }) {
  const l = useHk('hockey.lines', [team], [team])
  if (!l.data) return null
  const row = (x: R) => (
    <tr key={String(x.line_id)} className="border-t border-white/5 first:border-0">
      <Td>{String(x.names)}</Td>
      <Td right>{Number(x.minutes).toFixed(0)} min</Td>
      <Td right>{x.xgf_pct !== null ? `${(Number(x.xgf_pct) * 100).toFixed(1)}%` : '—'}</Td>
      <Td right className="text-faint">
        {x.gf}–{x.ga}
      </Td>
    </tr>
  )
  return (
    <Panel title="Lines and pairings (5v5 usage)" right={l.data.season ? seasonLabel(l.data.season) : ''} testid="hockey-team-lines">
      {(l.data.forwards as R[]).length ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <table className="w-full text-[11.5px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th>Forward line</Th>
                <Th right>TOI</Th>
                <Th right>xGF%</Th>
                <Th right>GF–GA</Th>
              </tr>
            </thead>
            <tbody>{(l.data.forwards as R[]).map(row)}</tbody>
          </table>
          <table className="w-full text-[11.5px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th>Defence pairing</Th>
                <Th right>TOI</Th>
                <Th right>xGF%</Th>
                <Th right>GF–GA</Th>
              </tr>
            </thead>
            <tbody>{(l.data.pairs as R[]).map(row)}</tbody>
          </table>
        </div>
      ) : null}
      <p className="mt-1.5 text-[10.5px] text-faint">{l.data.note}</p>
    </Panel>
  )
}

function Xgar({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [pos, setPos] = useState<'' | 'F' | 'D' | 'G'>('')
  const x = useHk('hockey.xgar', [pos || undefined], [pos])
  if (!x.data) return null
  const rows = (x.data.rows as R[]).slice(0, 60)
  const label: Record<string, string> = { evOffence: 'EV off.', evDefence: 'EV def.', powerPlay: 'PP', finishing: 'Finish', penalties: 'Pen.', goaltending: 'Goalie' }
  return (
    <Panel title="JARVIS xGAR / xWAR" right={<>{(['', 'F', 'D', 'G'] as const).map((p) => <button key={p} onClick={() => setPos(p)} aria-pressed={pos === p} className={`rounded-sm border px-1.5 ${pos === p ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10'}`}>{p || 'All'}</button>)}</>} testid="hockey-xgar">
      {rows.length ? (
        <table className="w-full text-[11.5px]">
          <thead className="text-[10px] tracking-wider text-faint uppercase">
            <tr>
              <Th>#</Th>
              <Th>Player</Th>
              <Th right>Min</Th>
              <Th>Components (goals)</Th>
              <Th right>xGAR</Th>
              <Th right>xWAR</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className="border-t border-white/5 hover:bg-white/[0.03]">
                <Td className="text-faint">{i + 1}</Td>
                <Td>
                  <button className="hover:text-accent" onClick={() => openPlayer(r.id)}>
                    {r.name}
                  </button>{' '}
                  <span className="text-faint">
                    {r.position} {r.team}
                  </span>
                </Td>
                <Td right>{Math.round(r.minutes)}</Td>
                <Td className="text-[10.5px] text-muted">
                  {Object.entries(r.parts as Record<string, number>)
                    .map(([k, v]) => `${label[k] ?? k} ${v >= 0 ? '+' : ''}${v.toFixed(1)}`)
                    .join(' · ')}
                </Td>
                <Td right className={r.xgar >= 0 ? 'text-[#4dffb8]' : 'text-amber'}>
                  {f2(r.xgar, 1)}
                </Td>
                <Td right className="text-ink">
                  {f2(r.xwar, 2)}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty>Needs MoneyPuck data (loads daily).</Empty>
      )}
      <p className="mt-1.5 text-[10.5px] text-faint">{x.data.method}</p>
    </Panel>
  )
}

/** Head coach, coaching history and the latest scratches for an NHL team. */
export function TeamStaff({ team, openPlayer }: { team: string; openPlayer: (id: number) => void }) {
  const s = useHk('hockey.staff', [team], [team])
  if (!s.data) return null
  return (
    <Panel title="Coaching and lineup" right="NHL game centre" testid="hockey-team-staff">
      {s.data.headCoach ? (
        <div className="text-[12px]">
          Head coach: <span className="text-ink">{s.data.headCoach}</span> <span className="text-faint">(seen since {s.data.since})</span>
          {(s.data.history as R[]).length > 1 && <div className="text-[11px] text-muted">Earlier: {(s.data.history as R[]).slice(1).map((h) => `${h.head_coach} (to ${h.last})`).join(', ')}</div>}
        </div>
      ) : (
        <p className="text-[12px] text-faint">No game read yet.</p>
      )}
      {s.data.scratchDate && (
        <div className="mt-1 text-[11.5px] text-muted">
          Scratched on {s.data.scratchDate}:{' '}
          {(s.data.scratches as R[]).length
            ? (s.data.scratches as R[]).map((x) => (
                <button key={x.player_id} className="mr-2 hover:text-accent" onClick={() => openPlayer(x.player_id)}>
                  {x.name}
                </button>
              ))
            : 'none'}
        </div>
      )}
      <p className="mt-1.5 text-[10.5px] text-faint">{s.data.note}</p>
    </Panel>
  )
}
