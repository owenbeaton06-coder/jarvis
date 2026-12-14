// News & Briefing — the daily global hockey briefing (customisable by league and team), the news network
// with reliability labels (official data / credible reporting / rumour) and roster verification, and
// reported injuries. Every item links to its source with its date.
import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { call, errText } from '../lib/rpc'
import { toast } from '../state/store'
import { GameList } from './Leagues'
import { Btn, day, Empty, hk, Panel, Pill, Tabs, useHk, when, type R } from './kit'

const relTone = (r: string) => (r === 'rumour' ? 'warn' : r === 'official' ? 'good' : 'accent')
const open = (url: string) => void call('app.openExternal', url)

export function Desk({ openPlayer }: { openPlayer: (id: number) => void }) {
  const [tab, setTab] = useState<'briefing' | 'news' | 'injuries'>('briefing')
  const [busy, setBusy] = useState(false)
  return (
    <div className="space-y-3" data-testid="hockey-desk">
      <div className="flex items-center gap-2">
        <Tabs
          tabs={[
            { id: 'briefing', label: 'Daily briefing' },
            { id: 'news', label: 'News' },
            { id: 'injuries', label: 'Injury reports' }
          ]}
          value={tab}
          onChange={setTab}
        />
        <span className="ml-auto">
          <Btn
            busy={busy}
            onClick={() => (
              setBusy(true),
              void hk('hockey.syncNews')
                .then(
                  (r) => toast(String(r), 'info'),
                  (e) => toast(errText(e), 'error')
                )
                .finally(() => setBusy(false))
            )}
            testid="hockey-sync-news"
          >
            <RefreshCw size={11} /> Refresh feeds
          </Btn>
        </span>
      </div>
      {tab === 'briefing' && <Briefing openPlayer={openPlayer} />}
      {tab === 'news' && <News />}
      {tab === 'injuries' && <Injuries openPlayer={openPlayer} />}
    </div>
  )
}

function Briefing({ openPlayer }: { openPlayer: (id: number) => void }) {
  const b = useHk('hockey.briefing')
  const leagues = useHk('hockey.leagues')
  const [editing, setEditing] = useState(false)
  if (!b.data) return null
  const d = b.data
  const p = d.prefs as { leagues: string[]; teams: string[]; players: number[] }
  const toggle = (id: string) => void hk('hockey.briefingPrefs', { ...p, leagues: p.leagues.includes(id) ? p.leagues.filter((x) => x !== id) : [...p.leagues, id] }).then(b.reload)
  return (
    <div className="space-y-3" data-testid="hockey-briefing">
      <Panel
        title={`Global hockey briefing · ${d.date}`}
        right={
          <button className="text-accent hover:underline" onClick={() => setEditing(!editing)}>
            Customise
          </button>
        }
      >
        <p className="text-[11px] text-faint">{d.note}</p>
        {editing && (
          <div className="mt-2 flex flex-wrap gap-1 text-[11px]">
            <span className="text-faint">Leagues (none selected = all):</span>
            {((leagues.data as unknown as R[]) ?? [])
              .filter((l) => l.connected || l.coverage?.games)
              .map((l) => (
                <button
                  key={l.id}
                  onClick={() => toggle(l.id)}
                  aria-pressed={p.leagues.includes(l.id)}
                  className={`rounded-sm border px-2 py-0.5 ${p.leagues.includes(l.id) ? 'border-[#8fd3ff]/50 text-[#bfe6ff]' : 'border-white/10 text-muted'}`}
                >
                  {l.short}
                </button>
              ))}
            <span className="text-faint">· Teams follow your followed teams (Teams → Follow).</span>
          </div>
        )}
      </Panel>
      <div className="grid gap-3 lg:grid-cols-2">
        <GameList title="Results (last day)" games={d.results as R[]} empty="No results in the last day." showLeague />
        <GameList title="Today and tomorrow" games={d.upcoming as R[]} empty="No games in the next day." showLeague />
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Standings movers (week)">
          {(d.movers as R[]).length ? (
            (d.movers as R[]).map((m) => (
              <div key={m.team} className="text-[11.5px]">
                {m.team}: {m.from} → {m.to} <span className="text-faint">({m.pts} pts)</span>
              </div>
            ))
          ) : (
            <p className="text-[12px] text-faint">No team moved 3+ places this week.</p>
          )}
        </Panel>
        <Panel title="Transactions" right={<Pill tone="good">official rosters</Pill>}>
          {(d.transactions as R[]).length ? (
            (d.transactions as R[]).map((t) => (
              <div key={t.id} className="text-[11.5px]">
                {t.player_name}: {t.from_team ?? '—'} → {t.to_team ?? '—'}
              </div>
            ))
          ) : (
            <p className="text-[12px] text-faint">No roster moves detected in the last day.</p>
          )}
        </Panel>
        <Panel title="Watchlist and discoveries">
          {[...(d.alerts as R[]), ...(d.discoveries as R[])].length ? (
            <>
              {(d.alerts as R[]).map((a) => (
                <button key={`a${a.id}`} className="block text-left text-[11.5px] hover:text-accent" onClick={() => a.player_id && openPlayer(a.player_id)}>
                  {a.title}
                </button>
              ))}
              {(d.discoveries as R[]).map((x) => (
                <div key={`d${x.id}`} className="text-[11.5px] text-[#cbb8ff]">
                  {x.title}
                </div>
              ))}
            </>
          ) : (
            <p className="text-[12px] text-faint">Nothing new in the last day.</p>
          )}
        </Panel>
      </div>
      <Panel title="Injury reports (last two days)">
        {(d.injuries as R[]).length ? (
          (d.injuries as R[]).map((i) => (
            <div key={i.id} className="text-[11.5px]">
              <button className="hover:text-accent" onClick={() => openPlayer(i.id)}>
                {i.name}
              </button>
              : <span className="text-muted">{i.latest.title}</span> <span className="text-faint">({i.latest.source})</span>
            </div>
          ))
        ) : (
          <p className="text-[12px] text-faint">None reported for players JARVIS tracks.</p>
        )}
      </Panel>
      <Panel title="News">{(d.news as R[]).length ? <NewsList rows={d.news as R[]} /> : <p className="text-[12px] text-faint">No news in the last day (press “Refresh feeds”).</p>}</Panel>
    </div>
  )
}

function NewsList({ rows }: { rows: R[] }) {
  return (
    <div className="space-y-1" data-testid="hockey-news-list">
      {rows.map((n) => (
        <div key={n.id} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Pill tone={relTone(n.reliability) as never}>{n.reliability === 'rumour' ? 'rumour' : 'credible report'}</Pill>
            <Pill>{n.category}</Pill>
            <a className="text-ink hover:text-accent" href={n.url} onClick={(e) => (e.preventDefault(), open(n.url))}>
              {n.title}
            </a>
          </div>
          <div className="text-[10.5px] text-faint">
            {n.source} · {day(n.published)} {(n.teams as string[]).length ? `· ${(n.teams as string[]).join(', ')}` : ''}
          </div>
          {n.verification && <div className={`text-[10.5px] ${/^Confirmed/.test(n.verification) ? 'text-[#4dffb8]' : 'text-amber'}`}>{n.verification}</div>}
        </div>
      ))}
    </div>
  )
}

function News() {
  const [cat, setCat] = useState('')
  const [rel, setRel] = useState('')
  const n = useHk('hockey.news', [{ category: cat || undefined, reliability: rel || undefined, limit: 80 }], [cat, rel])
  const rows = (n.data as unknown as R[]) ?? []
  return (
    <Panel
      title="Hockey news"
      right={
        <>
          <select className="hud-input !h-6 !py-0 text-[11px]" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Topic">
            <option value="">All topics</option>
            {['trade', 'injury', 'signing', 'transaction', 'coaching', 'draft', 'international', 'general'].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select className="hud-input !h-6 !py-0 text-[11px]" value={rel} onChange={(e) => setRel(e.target.value)} aria-label="Reliability">
            <option value="">All</option>
            <option value="credible">Credible reporting</option>
            <option value="rumour">Rumours</option>
          </select>
        </>
      }
    >
      {rows.length ? <NewsList rows={rows} /> : <Empty>No news stored yet.</Empty>}
      <p className="mt-1.5 text-[10.5px] text-faint">
        Feeds: ESPN, Sportsnet, The Hockey News, CBS Sports (published RSS). “Rumour” = the outlet frames it as a report or speculation. Rumoured trades are checked against official NHL roster changes. Topic and tone are
        word-based classifications.
      </p>
    </Panel>
  )
}

function Injuries({ openPlayer }: { openPlayer: (id: number) => void }) {
  const i = useHk('hockey.injuries')
  if (!i.data) return null
  return (
    <Panel title="Injury and availability reports" right={<Pill tone="warn">as reported, not official</Pill>} testid="hockey-injuries">
      {(i.data.players as R[]).length ? (
        (i.data.players as R[]).map((p) => (
          <div key={p.id} className="border-t border-white/5 py-1 text-[11.5px] first:border-0">
            <button className="text-ink hover:text-accent" onClick={() => openPlayer(p.id)}>
              {p.name}
            </button>{' '}
            <span className="text-muted">{p.latest.title}</span>{' '}
            <span className="text-faint">
              ({p.latest.source}, {when(p.latest.published)}; {p.reports} report{p.reports === 1 ? '' : 's'})
            </span>
          </div>
        ))
      ) : (
        <p className="text-[12px] text-faint">No injury reports matched to players JARVIS tracks.</p>
      )}
      <p className="mt-1.5 text-[10.5px] text-faint">{i.data.note}</p>
    </Panel>
  )
}
