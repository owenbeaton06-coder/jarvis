// Prospect Centre additions — prospect cards (headshot, organisation, latest season, JARVIS projection
// and a development sparkline) and Watchlist 2.0: custom lists, priorities, personal notes, grouping by
// list / draft class / league / position, comparison, monitoring history and evidence-backed alerts.
import { useState } from 'react'
import { GitCompare, Plus, Trash2 } from 'lucide-react'
import { seasonLabel } from '@shared/hockey'
import { errText } from '../lib/rpc'
import { toast } from '../state/store'
import { Btn, Empty, f2, Flag, Headshot, hk, Label, Panel, Pill, Td, Th, useHk, when, type R } from './kit'

export function Sparkline({ points, w = 90, h = 26 }: { points: { season: number; ppg: number; league: string }[]; w?: number; h?: number }) {
  if (points.length < 2) return <span className="text-[10px] text-faint">one season</span>
  const max = Math.max(...points.map((p) => p.ppg), 0.1)
  const xy = points.map((p, i) => [4 + (i / (points.length - 1)) * (w - 8), h - 4 - (p.ppg / max) * (h - 8)])
  return (
    <svg width={w} height={h} role="img" aria-label={`Points per game: ${points.map((p) => `${seasonLabel(p.season)} ${p.league} ${p.ppg.toFixed(2)}`).join(', ')}`}>
      <title>{points.map((p) => `${seasonLabel(p.season)} ${p.league}: ${p.ppg.toFixed(2)} P/GP`).join('\n')}</title>
      <polyline points={xy.map((p) => p.join(',')).join(' ')} fill="none" stroke="#8fd3ff" strokeWidth="2" strokeLinejoin="round" />
      {xy.map((p, i) => (
        <circle key={i} cx={p[0]} cy={p[1]} r={i === xy.length - 1 ? 3 : 2} fill={i === xy.length - 1 ? '#e9f4ff' : '#8fd3ff'} />
      ))}
    </svg>
  )
}

export function ProspectCards({ openPlayer }: { openPlayer: (id: number) => void }) {
  const p = useHk('hockey.prospects', [{ limit: 60 }])
  if (p.error) return <Empty>{p.error}</Empty>
  if (!p.data) return null
  const rows = p.data.rows as R[]
  if (!rows.length) return <Empty>No ranked prospects yet: prospect profiles load gradually with the research job.</Empty>
  return (
    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" data-testid="hockey-prospect-cards">
      {rows.map((r) => (
        <button
          key={r.id}
          onClick={() => openPlayer(r.id)}
          className="group rounded-lg border border-white/[0.07] bg-[linear-gradient(160deg,rgba(20,44,76,0.6),rgba(5,10,18,0.7))] p-3 text-left hover:border-[#8fd3ff]/40"
        >
          <div className="flex items-start gap-2.5">
            <Headshot src={r.headshot} name={r.name} size={56} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 text-[10px] text-faint">
                <span className="font-display text-[15px] text-[#8fd3ff]/80">#{r.jarvisRank}</span> JARVIS rank
              </div>
              <div className="truncate text-[13px] text-ink group-hover:text-[#bfe6ff]">{r.name}</div>
              <div className="text-[10.5px] text-muted">
                {r.position} {r.shoots} · {r.org} <Flag code={r.country} />
              </div>
            </div>
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div className="text-[10.5px] text-muted">
              {r.latest ? (
                <>
                  {r.latest.league} {seasonLabel(r.latest.season)}
                  <span className="block text-ink">
                    {r.latest.pts} P / {r.latest.gp} GP
                  </span>
                </>
              ) : (
                '—'
              )}
            </div>
            <Sparkline points={(r.trend ?? []) as never} />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <Pill tone="violet">NHLe/82 {f2(r.projection.nhle82, 1)}</Pill>
            <Pill>{r.draftOverall ? `${r.draftYear} #${r.draftOverall}` : 'undrafted'}</Pill>
            {r.flag && <Pill tone="accent">{r.flag}</Pill>}
            {r.breakout && <Pill tone="warn">breakout</Pill>}
          </div>
        </button>
      ))}
    </div>
  )
}

type Group = 'list' | 'draft' | 'league' | 'position'

export function Watchlists({ openPlayer, openLeaguePlayer, addCompare }: { openPlayer: (id: number) => void; openLeaguePlayer: (league: string, ext: string) => void; addCompare: (id: number) => void }) {
  const w = useHk('hockey.watchlists')
  const alerts = useHk('hockey.alerts')
  const [group, setGroup] = useState<Group>('list')
  const [name, setName] = useState('')
  const [sel, setSel] = useState<number[]>([])
  const [hist, setHist] = useState<string | null>(null)
  if (w.error) return <Empty>{w.error}</Empty>
  if (!w.data) return null
  const lists = w.data as unknown as R[]
  const items: R[] = lists.flatMap((l) => (l.items as R[]).map((i): R => ({ ...i, listName: l.name })))
  const keyOf = (i: R): string =>
    group === 'list'
      ? String(i.listName)
      : group === 'draft'
        ? i.draftClass
          ? `Draft class ${i.draftClass}`
          : 'No draft class'
        : group === 'league'
          ? String(i.state?.league ?? 'Unknown league')
          : String(i.position ?? 'Unknown position')
  const groups = [...new Set(items.map(keyOf))].sort()
  const open = (i: R) =>
    String(i.subject).startsWith('p:') ? openPlayer(Number(String(i.subject).slice(2))) : String(i.subject).startsWith('x:') ? openLeaguePlayer(...(String(i.subject).slice(2).split(':') as [string, string])) : undefined
  return (
    <div className="space-y-3" data-testid="hockey-watchlists">
      <Panel
        title="Watchlists"
        right={
          <>
            <input className="hud-input !h-6 w-40 !py-0" placeholder="New list name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New watchlist name" />
            <Btn
              onClick={() =>
                void hk('hockey.createWatchlist', name).then(
                  () => (setName(''), w.reload()),
                  (e) => toast(errText(e), 'error')
                )
              }
              disabled={!name.trim()}
              testid="hockey-create-watchlist"
            >
              <Plus size={11} /> Create
            </Btn>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <span className="text-faint">Organise by</span>
          {(['list', 'draft', 'league', 'position'] as Group[]).map((g) => (
            <button key={g} onClick={() => setGroup(g)} aria-pressed={group === g} className={`rounded-sm border px-2 py-0.5 ${group === g ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}>
              {g === 'draft' ? 'draft class' : g}
            </button>
          ))}
          {sel.length >= 2 && (
            <Btn onClick={() => (sel.forEach(addCompare), toast('Added to the comparison (Players).', 'info'), setSel([]))}>
              <GitCompare size={11} /> Compare {sel.length}
            </Btn>
          )}
          <Btn onClick={() => void hk('hockey.monitor').then((r) => toast(`Checked ${r.checked} player(s): ${r.alerts} new alert(s).`, 'info'))}>Check now</Btn>
          <span className="ml-auto text-faint">{items.length} watched · monitored every research run</span>
        </div>
        {lists.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
            {lists.map((l) => (
              <span key={l.id} className="inline-flex items-center gap-1 rounded-sm border border-white/10 px-1.5 py-0.5">
                {l.name} <span className="text-faint">({(l.items as R[]).length})</span>
                <button
                  aria-label={`Delete ${l.name}`}
                  className="text-faint hover:text-crimson"
                  onClick={() => confirm(`Delete the list “${l.name}”? Its players stop being monitored unless they are on another list.`) && void hk('hockey.deleteWatchlist', l.id).then(w.reload)}
                >
                  <Trash2 size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
      </Panel>
      {!items.length && <Empty testid="hockey-watch-empty">No one on a watchlist yet. Open a player and press “Watch”.</Empty>}
      {groups.map((g) => (
        <Panel key={g} title={g}>
          <table className="w-full text-[11.5px]">
            <thead className="text-[10px] tracking-wider text-faint uppercase">
              <tr>
                <Th></Th>
                <Th>Player</Th>
                <Th>Now</Th>
                <Th right>GP</Th>
                <Th right>P</Th>
                <Th>Rank</Th>
                <Th>Priority</Th>
                <Th>Your notes</Th>
                <Th>Latest alert</Th>
                <Th></Th>
              </tr>
            </thead>
            <tbody>
              {items
                .filter((i) => keyOf(i) === g)
                .map((i) => (
                  <tr key={i.id} className="border-t border-white/5 align-top" data-testid="hockey-watch-item">
                    <Td>
                      {i.player_id && (
                        <input
                          type="checkbox"
                          checked={sel.includes(i.player_id)}
                          onChange={(e) => setSel(e.target.checked ? [...sel, i.player_id] : sel.filter((x) => x !== i.player_id))}
                          aria-label={`Select ${i.name}`}
                        />
                      )}
                    </Td>
                    <Td>
                      <button className="flex items-center gap-1.5 text-left hover:text-accent" onClick={() => open(i)}>
                        <Headshot src={i.headshot} name={i.name} size={26} />
                        <span>
                          {i.name} <Flag code={i.country} />
                          <span className="block text-[10px] text-faint">
                            {i.position ?? ''} {i.org ? `· ${i.org}` : ''} {group !== 'list' ? `· ${i.listName}` : ''}
                          </span>
                        </span>
                      </button>
                    </Td>
                    <Td className="text-muted">
                      {i.state?.league ?? '—'} <span className="text-faint">{i.state?.team ?? ''}</span>
                      {i.state?.season && <span className="block text-[10px] text-faint">{seasonLabel(i.state.season)}</span>}
                    </Td>
                    <Td right>{i.state?.gp ?? '—'}</Td>
                    <Td right className="text-ink">
                      {i.state?.pts ?? '—'}
                    </Td>
                    <Td>{i.state?.rank ? `CSS #${i.state.rank}` : '—'}</Td>
                    <Td>
                      <select
                        className="hud-input !h-6 !py-0 text-[11px]"
                        value={i.priority}
                        onChange={(e) => void hk('hockey.updateWatch', i.id, { priority: Number(e.target.value) }).then(w.reload)}
                        aria-label={`Priority for ${i.name}`}
                      >
                        <option value={1}>High</option>
                        <option value={2}>Normal</option>
                        <option value={3}>Low</option>
                      </select>
                    </Td>
                    <Td>
                      <NoteEditor value={i.notes} save={(n) => void hk('hockey.updateWatch', i.id, { notes: n }).then(() => (toast('Note saved.', 'info'), w.reload()))} />
                    </Td>
                    <Td className="max-w-[220px] text-muted">
                      {(i.alerts as R[])[0] ? (
                        <>
                          {(i.alerts as R[])[0].title}
                          <span className="block text-[10px] text-faint">{when((i.alerts as R[])[0].at)}</span>
                        </>
                      ) : (
                        <span className="text-faint">
                          none yet ({i.snapshots} snapshot{i.snapshots === 1 ? '' : 's'})
                        </span>
                      )}
                    </Td>
                    <Td>
                      <button className="text-[10.5px] text-accent hover:underline" onClick={() => setHist(hist === i.subject ? null : i.subject)}>
                        history
                      </button>
                      <button className="ml-2 text-faint hover:text-crimson" aria-label={`Remove ${i.name}`} onClick={() => void hk('hockey.unwatch', i.id).then(w.reload)}>
                        <Trash2 size={11} />
                      </button>
                    </Td>
                  </tr>
                ))}
            </tbody>
          </table>
          {hist && items.some((i) => i.subject === hist && keyOf(i) === g) && <History subject={hist} />}
        </Panel>
      ))}
      <Panel title="Alerts" right={<Label kind="stat" />} testid="hockey-alerts">
        {((alerts.data as unknown as R[]) ?? []).length ? (
          ((alerts.data as unknown as R[]) ?? []).map((a) => (
            <div key={a.id} className="border-t border-white/5 py-1.5 text-[11.5px] first:border-0">
              <div>
                <span className="text-faint">{when(a.at)}</span> <span className="text-[#8fd3ff]">{String(a.kind).replace('watch:', '')}</span> <span className="text-ink">{a.title}</span>
              </div>
              <div className="text-muted">{a.detail}</div>
              <div className="mt-0.5 flex flex-wrap gap-1">
                {(a.evidence as R[]).map((e, k) => (
                  <Pill key={k}>
                    {e.label}: {e.before ?? '—'} → {e.after ?? '—'} · {e.source}
                  </Pill>
                ))}
              </div>
            </div>
          ))
        ) : (
          <p className="text-[12px] text-faint">
            No alerts yet. JARVIS compares each watched player’s statistics, team, league, ranking and scouting at every research run and alerts on meaningful changes, with the evidence.
          </p>
        )}
      </Panel>
    </div>
  )
}

function NoteEditor({ value, save }: { value: string; save: (v: string) => void }) {
  const [v, setV] = useState(value)
  const [edit, setEdit] = useState(false)
  if (!edit)
    return (
      <button className="max-w-[200px] text-left text-muted hover:text-ink" onClick={() => setEdit(true)}>
        {value || <span className="text-faint">add a note</span>}
      </button>
    )
  return (
    <span className="flex gap-1">
      <input className="hud-input !h-6 !py-0" value={v} onChange={(e) => setV(e.target.value)} aria-label="Note" autoFocus onKeyDown={(e) => e.key === 'Enter' && (save(v), setEdit(false))} />
      <Btn onClick={() => (save(v), setEdit(false))}>Save</Btn>
    </span>
  )
}

function History({ subject }: { subject: string }) {
  const h = useHk('hockey.watchHistory', [subject], [subject])
  const rows = (h.data as unknown as R[]) ?? []
  return (
    <div className="mt-2 rounded-sm border border-white/[0.06] bg-black/20 p-2 text-[11px]" data-testid="hockey-watch-history">
      <div className="mb-1 text-faint">Performance history (each change JARVIS recorded)</div>
      <table className="w-full">
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-white/5 first:border-0">
              <Td className="text-faint">{when(r.at)}</Td>
              <Td>
                {r.league ?? '—'} {r.team ?? ''}
              </Td>
              <Td right>{r.gp ?? '—'} GP</Td>
              <Td right>{r.pts ?? '—'} P</Td>
              <Td>{r.rank ? `CSS #${r.rank}` : ''}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
