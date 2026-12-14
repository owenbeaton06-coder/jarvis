// PROSPECT WATCHLIST 2.0 — permanent, user-defined lists of players (NHL-database players, league-feed
// players and ranked draft prospects) with priority and notes, plus automatic monitoring: each research
// cycle snapshots every watched player's state and compares it with the previous snapshot. Meaningful
// changes (scoring runs, production trends, big games, team/league moves, ranking moves, new scouting
// evaluations) become alerts that carry their evidence — the before/after values, source and dates.
// Trending players come from daily snapshots of season totals (points gained over the last 7 days).
import type Database from 'better-sqlite3'
import { seasonLabel } from '@shared/hockey'
import type { HockeyGlobal } from './global'
import type { HockeyService } from './service'

type Row = Record<string, unknown>
const DAY = 86400_000
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}

export type WatchSubject = { kind: 'player'; id: number } | { kind: 'league'; league: string; extId: string } | { kind: 'ranked'; year: number; name: string; birthDate: string }
export const subjectKey = (s: WatchSubject): string => (s.kind === 'player' ? `p:${s.id}` : s.kind === 'league' ? `x:${s.league}:${s.extId}` : `r:${s.year}:${s.name}|${s.birthDate}`)

export interface WatchState {
  name: string
  team: string | null
  league: string | null
  season: number | null
  gp: number | null
  g: number | null
  a: number | null
  pts: number | null
  rank: number | null
  rankCategory: string | null
  scoutRun: number | null
  scoutSummary: string | null
  asOf: string | null
  source: string
}
export interface Evidence {
  label: string
  before: string | number | null
  after: string | number | null
  source: string
  asOf: string | null
}
export interface WatchAlert {
  kind: 'streak' | 'production' | 'big-game' | 'team' | 'league' | 'ranking' | 'scouting'
  title: string
  detail: string
  evidence: Evidence[]
}

/** Compare two snapshots of one player: the alerts a change justifies (pure; tested directly). */
export function compareStates(prev: WatchState, cur: WatchState, prevAt: string): WatchAlert[] {
  const out: WatchAlert[] = []
  const since = prevAt.slice(0, 10)
  const ev = (label: string, before: string | number | null, after: string | number | null): Evidence => ({ label, before, after, source: cur.source, asOf: cur.asOf })
  const sameSeason = prev.season !== null && prev.season === cur.season && prev.league === cur.league
  if (sameSeason && cur.gp !== null && prev.gp !== null && cur.pts !== null && prev.pts !== null) {
    const dgp = cur.gp - prev.gp
    const dpts = cur.pts - prev.pts
    const before = prev.gp > 0 ? prev.pts / prev.gp : null
    if (dgp === 1 && dpts >= 4)
      out.push({
        kind: 'big-game',
        title: `${cur.name}: ${dpts}-point game`,
        detail: `${dpts} points in his latest game (${cur.league}).`,
        evidence: [ev('Points', prev.pts, cur.pts), ev('Games played', prev.gp, cur.gp)]
      })
    else if (dgp >= 3 && dpts >= dgp + 2)
      out.push({
        kind: 'streak',
        title: `${cur.name}: ${dpts} points in ${dgp} games`,
        detail: `A scoring run since ${since}: ${(dpts / dgp).toFixed(2)} points per game over the new games (${cur.league}).`,
        evidence: [ev('Points', prev.pts, cur.pts), ev('Games played', prev.gp, cur.gp)]
      })
    if (dgp >= 5 && before !== null && before > 0) {
      const recent = dpts / dgp
      const change = (recent - before) / before
      if (Math.abs(change) >= 0.5)
        out.push({
          kind: 'production',
          title: `${cur.name}: production ${change > 0 ? 'up' : 'down'} ${Math.round(Math.abs(change) * 100)}%`,
          detail: `${recent.toFixed(2)} points per game over his last ${dgp} games against ${before.toFixed(2)} before ${since} (${cur.league}). A statistical trend, not a scouting judgement.`,
          evidence: [ev('Points per game (before)', before.toFixed(2), null), ev('Points per game (recent games)', null, recent.toFixed(2)), ev('Games in window', null, dgp)]
        })
    }
  }
  if (prev.league && cur.league && prev.league !== cur.league && cur.season !== null && (prev.season === null || cur.season >= prev.season))
    out.push({
      kind: 'league',
      title: `${cur.name}: ${prev.league} → ${cur.league}`,
      detail: `Now recorded in ${cur.league}${cur.team ? ` with ${cur.team}` : ''}.`,
      evidence: [ev('League', prev.league, cur.league), ev('Team', prev.team, cur.team)]
    })
  else if (prev.team && cur.team && prev.team !== cur.team)
    out.push({ kind: 'team', title: `${cur.name}: ${prev.team} → ${cur.team}`, detail: `Team changed${cur.league ? ` (${cur.league})` : ''}.`, evidence: [ev('Team', prev.team, cur.team)] })
  if (prev.rank !== null && cur.rank !== null && prev.rankCategory === cur.rankCategory && Math.abs(prev.rank - cur.rank) >= 5)
    out.push({
      kind: 'ranking',
      title: `${cur.name}: Central Scouting ${prev.rank} → ${cur.rank}`,
      detail: `${cur.rank < prev.rank ? 'Up' : 'Down'} ${Math.abs(prev.rank - cur.rank)} places (${cur.rankCategory}).`,
      evidence: [{ label: 'NHL Central Scouting rank', before: prev.rank, after: cur.rank, source: 'NHL Central Scouting', asOf: cur.asOf }]
    })
  if (cur.scoutRun !== null && cur.scoutRun !== prev.scoutRun)
    out.push({
      kind: 'scouting',
      title: `${cur.name}: new scouting evaluation`,
      detail: cur.scoutSummary ?? 'The AI scouting department filed a new consolidated report.',
      evidence: [{ label: 'Scouting run', before: prev.scoutRun, after: cur.scoutRun, source: 'JARVIS scouting department (AI)', asOf: cur.asOf }]
    })
  return out
}

export class HockeyWatch {
  constructor(private d: { db: Database.Database; base: HockeyService; global: HockeyGlobal }) {}
  private get db() {
    return this.d.db
  }
  private iso() {
    return this.d.base.iso()
  }

  // ---------------------------------------------------------------- lists
  lists() {
    const lists = this.db.prepare('SELECT * FROM hk_watchlists ORDER BY id').all() as Row[]
    const items = this.db.prepare('SELECT * FROM hk_watch_items ORDER BY priority, added_at').all() as Row[]
    return lists.map((l): Row & { items: Row[] } => ({ ...l, items: items.filter((i) => i.list_id === l.id).map((i) => this.itemView(i)) }))
  }
  private itemView(i: Row): Row {
    const subj = String(i.subject)
    const st = this.state(subj)
    const snaps = this.db.prepare('SELECT at FROM hk_watch_snapshots WHERE subject = ? ORDER BY at').all(subj) as { at: string }[]
    const alerts = this.db.prepare('SELECT id, at, kind, title, detail, evidence FROM hk_findings WHERE dedupe LIKE ? ORDER BY id DESC LIMIT 5').all(`watch:${subj}:%`) as Row[]
    const p = i.player_id
      ? (this.db.prepare('SELECT position, birth_date, birth_country, headshot, draft_year, draft_overall, is_prospect_of FROM hk_players WHERE id = ?').get(i.player_id) as Row | undefined)
      : undefined
    const x = subj.startsWith('x:') ? (this.db.prepare('SELECT position, nationality, headshot FROM hk_league_players WHERE league = ? AND ext_id = ?').get(...subj.slice(2).split(':')) as Row | undefined) : undefined
    const r = subj.startsWith('r:')
      ? (this.db
          .prepare('SELECT position, birth_date, country, draft_year FROM hk_draft_rankings WHERE draft_year = ? AND name = ? ORDER BY day DESC LIMIT 1')
          .get(Number(subj.split(':')[1]), subj.split(':').slice(2).join(':').split('|')[0]) as Row | undefined)
      : undefined
    return {
      ...i,
      state: st,
      position: p?.position ?? x?.position ?? r?.position ?? null,
      birthDate: p?.birth_date ?? r?.birth_date ?? null,
      country: p?.birth_country ?? x?.nationality ?? r?.country ?? null,
      headshot: p?.headshot ?? x?.headshot ?? null,
      draftClass: p?.draft_year ?? r?.draft_year ?? null,
      org: p?.is_prospect_of ?? null,
      snapshots: snaps.length,
      alerts: alerts.map((a) => ({ ...a, evidence: J(a.evidence, []) }))
    }
  }
  createList(name: string, description = ''): number {
    return Number(this.db.prepare('INSERT INTO hk_watchlists (name, description, created_at) VALUES (?, ?, ?)').run(name.trim(), description, this.iso()).lastInsertRowid)
  }
  renameList(id: number, name: string, description?: string): void {
    this.db.prepare('UPDATE hk_watchlists SET name = ?, description = COALESCE(?, description) WHERE id = ?').run(name.trim(), description ?? null, id)
  }
  deleteList(id: number): void {
    this.db.prepare('DELETE FROM hk_watchlists WHERE id = ?').run(id)
  }
  /** Add a player to a list (the default "Watchlist" is created on first use). Returns the item id. */
  add(s: WatchSubject, o: { listId?: number; priority?: 1 | 2 | 3; notes?: string } = {}): number {
    const listId = o.listId ?? (this.db.prepare('SELECT id FROM hk_watchlists ORDER BY id LIMIT 1').get() as { id: number } | undefined)?.id ?? this.createList('Watchlist', 'Players JARVIS monitors for you')
    const key = subjectKey(s)
    const st = this.state(key)
    if (!st) throw new Error('That player is not in the hockey database.')
    this.db
      .prepare(
        "INSERT INTO hk_watch_items (list_id, subject, player_id, name, priority, notes, added_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(list_id, subject) DO UPDATE SET priority = excluded.priority, notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE hk_watch_items.notes END"
      )
      .run(listId, key, s.kind === 'player' ? s.id : null, st.name, o.priority ?? 2, o.notes ?? '', this.iso())
    // The baseline snapshot, so the first comparison has something to compare against.
    if (!this.db.prepare('SELECT 1 FROM hk_watch_snapshots WHERE subject = ?').get(key))
      this.db.prepare('INSERT OR IGNORE INTO hk_watch_snapshots (subject, at, data) VALUES (?, ?, ?)').run(key, this.iso(), JSON.stringify(st))
    return Number((this.db.prepare('SELECT id FROM hk_watch_items WHERE list_id = ? AND subject = ?').get(listId, key) as { id: number }).id)
  }
  update(itemId: number, p: { priority?: 1 | 2 | 3; notes?: string; listId?: number }): void {
    const i = this.db.prepare('SELECT * FROM hk_watch_items WHERE id = ?').get(itemId) as Row | undefined
    if (!i) throw new Error('No such watchlist entry.')
    this.db.prepare('UPDATE hk_watch_items SET priority = ?, notes = ?, list_id = ? WHERE id = ?').run(p.priority ?? i.priority, p.notes ?? i.notes, p.listId ?? i.list_id, itemId)
  }
  remove(itemId: number): void {
    this.db.prepare('DELETE FROM hk_watch_items WHERE id = ?').run(itemId)
  }
  watchedIn(key: string): { listId: number; itemId: number; priority: number; notes: string }[] {
    return (this.db.prepare('SELECT list_id, id, priority, notes FROM hk_watch_items WHERE subject = ?').all(key) as Row[]).map((r) => ({
      listId: Number(r.list_id),
      itemId: Number(r.id),
      priority: Number(r.priority),
      notes: String(r.notes)
    }))
  }
  history(key: string) {
    return (this.db.prepare('SELECT at, data FROM hk_watch_snapshots WHERE subject = ? ORDER BY at').all(key) as { at: string; data: string }[]).map((r) => ({ at: r.at, ...J<WatchState>(r.data, {} as WatchState) }))
  }

  // ---------------------------------------------------------------- state and monitoring
  /** A watched player's current state from the database (null when the subject no longer exists). */
  state(key: string): WatchState | null {
    if (key.startsWith('p:')) {
      const id = Number(key.slice(2))
      const p = this.db.prepare('SELECT full_name, team, is_prospect_of, birth_date, profile_at, retrieved_at FROM hk_players WHERE id = ?').get(id) as Row | undefined
      if (!p) return null
      // The current NHL season when he plays there; otherwise his latest regular season in any league.
      const nhl = this.db.prepare("SELECT season, team, gp, g, a, pts, retrieved_at FROM hk_player_seasons WHERE player_id = ? AND league = 'NHL' AND seq = -1 ORDER BY season DESC LIMIT 1").get(id) as Row | undefined
      const latest = this.db
        .prepare(
          'SELECT season, league, team, sum(gp) AS gp, sum(g) AS g, sum(a) AS a, sum(pts) AS pts, max(retrieved_at) AS retrieved_at FROM hk_player_seasons WHERE player_id = ? AND game_type = 2 AND seq >= 0 GROUP BY season, league ORDER BY season DESC, gp DESC LIMIT 1'
        )
        .get(id) as Row | undefined
      const useNhl = nhl && (!latest || Number(nhl.season) >= Number(latest.season))
      const s = useNhl ? { ...nhl, league: 'NHL' } : latest
      const linked = this.db
        .prepare(
          'SELECT lp.league, s.season, s.team_key, s.gp, s.g, s.a, s.pts, s.retrieved_at FROM hk_league_players lp JOIN hk_league_player_seasons s ON s.league = lp.league AND s.ext_id = lp.ext_id WHERE lp.player_id = ? ORDER BY s.season DESC LIMIT 1'
        )
        .get(id) as Row | undefined
      const fresh =
        linked && (!s || Number(linked.season) >= Number(s.season ?? 0)) && Number(linked.gp ?? 0) >= Number(s?.gp ?? 0)
          ? { season: linked.season, league: this.d.global.leagueRow(String(linked.league)).short, team: linked.team_key, gp: linked.gp, g: linked.g, a: linked.a, pts: linked.pts, retrieved_at: linked.retrieved_at }
          : s
      const rank = this.rankFor(String(p.full_name), (p.birth_date as string) ?? null)
      const scout = this.db.prepare("SELECT id, summary FROM hk_scout_runs WHERE player_id = ? AND status = 'done' ORDER BY id DESC LIMIT 1").get(id) as Row | undefined
      return {
        name: String(p.full_name),
        team: (fresh?.team as string) ?? (p.team as string) ?? null,
        league: (fresh?.league as string) ?? null,
        season: fresh?.season ? Number(fresh.season) : null,
        gp: numOrNull(fresh?.gp),
        g: numOrNull(fresh?.g),
        a: numOrNull(fresh?.a),
        pts: numOrNull(fresh?.pts),
        rank: rank?.rank ?? null,
        rankCategory: rank?.category ?? null,
        scoutRun: scout ? Number(scout.id) : null,
        scoutSummary: (scout?.summary as string) ?? null,
        asOf: (fresh?.retrieved_at as string) ?? (p.retrieved_at as string),
        source: linked && fresh?.league !== s?.league ? 'league feed' : 'NHL'
      }
    }
    if (key.startsWith('x:')) {
      const [league, extId] = key.slice(2).split(':')
      const p = this.db.prepare('SELECT full_name, team_key, player_id FROM hk_league_players WHERE league = ? AND ext_id = ?').get(league, extId) as Row | undefined
      if (!p) return null
      const s = this.db.prepare('SELECT season, team_key, gp, g, a, pts, retrieved_at FROM hk_league_player_seasons WHERE league = ? AND ext_id = ? ORDER BY season DESC, gp DESC LIMIT 1').get(league, extId) as
        Row | undefined
      const team = s ? ((this.db.prepare('SELECT name FROM hk_league_teams WHERE league = ? AND key = ?').get(league, s.team_key) as { name: string } | undefined)?.name ?? String(s.team_key)) : null
      return {
        name: String(p.full_name),
        team,
        league: this.d.global.leagueRow(league).short,
        season: s ? Number(s.season) : null,
        gp: numOrNull(s?.gp),
        g: numOrNull(s?.g),
        a: numOrNull(s?.a),
        pts: numOrNull(s?.pts),
        rank: null,
        rankCategory: null,
        scoutRun: null,
        scoutSummary: null,
        asOf: (s?.retrieved_at as string) ?? null,
        source: this.d.global.leagueRow(league).short
      }
    }
    if (key.startsWith('r:')) {
      const rest = key.slice(2)
      const year = Number(rest.split(':')[0])
      const [name, birth] = rest.slice(rest.indexOf(':') + 1).split('|')
      const r = this.rankFor(name, birth || null, year)
      const row = this.db.prepare('SELECT club, league, retrieved_at FROM hk_draft_rankings WHERE draft_year = ? AND name = ? ORDER BY day DESC LIMIT 1').get(year, name) as Row | undefined
      if (!row) return null
      return {
        name,
        team: (row.club as string) ?? null,
        league: (row.league as string) ?? null,
        season: null,
        gp: null,
        g: null,
        a: null,
        pts: null,
        rank: r?.rank ?? null,
        rankCategory: r?.category ?? null,
        scoutRun: null,
        scoutSummary: null,
        asOf: String(row.retrieved_at),
        source: 'NHL Central Scouting'
      }
    }
    return null
  }
  private rankFor(name: string, birth: string | null, year?: number): { rank: number; category: string } | null {
    const r = this.db
      .prepare(
        `SELECT coalesce(final_rank, midterm_rank) AS rank, category FROM hk_draft_rankings WHERE name = ? ${birth ? 'AND birth_date = ?' : ''} ${year ? 'AND draft_year = ?' : ''} ORDER BY draft_year DESC, day DESC LIMIT 1`
      )
      .get(...[name, ...(birth ? [birth] : []), ...(year ? [year] : [])]) as { rank: number | null; category: string } | undefined
    return r?.rank ? { rank: r.rank, category: r.category } : null
  }

  /** One monitoring pass over every watched player: snapshot changes and raise evidence-backed alerts. */
  monitor(): { checked: number; alerts: number } {
    const items = this.db.prepare('SELECT subject, min(priority) AS priority FROM hk_watch_items GROUP BY subject').all() as { subject: string; priority: number }[]
    let alerts = 0
    for (const it of items) {
      const cur = this.state(it.subject)
      if (!cur) continue
      const last = this.db.prepare('SELECT at, data FROM hk_watch_snapshots WHERE subject = ? ORDER BY at DESC LIMIT 1').get(it.subject) as { at: string; data: string } | undefined
      const prev = last ? J<WatchState | null>(last.data, null) : null
      const same = prev && JSON.stringify({ ...prev, asOf: null }) === JSON.stringify({ ...cur, asOf: null })
      if (same) continue
      this.db.prepare('INSERT OR REPLACE INTO hk_watch_snapshots (subject, at, data) VALUES (?, ?, ?)').run(it.subject, this.iso(), JSON.stringify(cur))
      if (!prev || !last || last.at === this.iso()) continue
      for (const a of compareStates(prev, cur, last.at)) {
        const pid = it.subject.startsWith('p:') ? Number(it.subject.slice(2)) : null
        const res = this.db
          .prepare('INSERT OR IGNORE INTO hk_findings (at, kind, title, detail, player_id, importance, dedupe, evidence) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(
            this.iso(),
            `watch:${a.kind}`,
            a.title.slice(0, 200),
            a.detail.slice(0, 1000),
            pid,
            it.priority === 1 ? 3 : 2,
            `watch:${it.subject}:${a.kind}:${cur.season ?? ''}:${cur.gp ?? ''}:${cur.team ?? ''}:${cur.rank ?? ''}:${cur.scoutRun ?? ''}`,
            JSON.stringify(a.evidence)
          )
        alerts += res.changes
      }
    }
    return { checked: items.length, alerts }
  }
  alerts(limit = 50) {
    return (this.db.prepare("SELECT * FROM hk_findings WHERE kind LIKE 'watch:%' ORDER BY id DESC LIMIT ?").all(limit) as Row[]).map((r): Row => ({ ...r, evidence: J(r.evidence, []) }))
  }

  // ---------------------------------------------------------------- trending
  /** Daily snapshot of current-season totals (NHL and league feeds), kept 35 days, for trend detection. */
  snapshotSeasons(): number {
    const day = this.iso().slice(0, 10)
    if (this.db.prepare("SELECT 1 FROM hk_watch_snapshots WHERE subject LIKE 'season:%' AND at = ? LIMIT 1").get(day)) return 0
    const season = this.d.base.season()
    const ins = this.db.prepare('INSERT OR IGNORE INTO hk_watch_snapshots (subject, at, data) VALUES (?, ?, ?)')
    let n = 0
    this.db.transaction(() => {
      for (const r of this.db.prepare("SELECT player_id, gp, g, pts FROM hk_player_seasons WHERE league = 'NHL' AND seq = -1 AND season = ?").all(season) as Row[]) {
        ins.run(`season:NHL:${r.player_id}`, day, JSON.stringify({ gp: r.gp, g: r.g, pts: r.pts }))
        n++
      }
      for (const r of this.db.prepare('SELECT league, ext_id, sum(gp) AS gp, sum(g) AS g, sum(pts) AS pts FROM hk_league_player_seasons WHERE season = ? GROUP BY league, ext_id').all(season) as Row[]) {
        ins.run(`season:${r.league}:${r.ext_id}`, day, JSON.stringify({ gp: r.gp, g: r.g, pts: r.pts }))
        n++
      }
      this.db.prepare("DELETE FROM hk_watch_snapshots WHERE subject LIKE 'season:%' AND at < ?").run(new Date(this.d.base.now().getTime() - 35 * DAY).toISOString().slice(0, 10))
    })()
    return n
  }
  /** Players with the most points over the last `days` days (at least 3 games in the window). */
  trending(days = 7, limit = 10) {
    const today = this.iso().slice(0, 10)
    const from = new Date(this.d.base.now().getTime() - days * DAY).toISOString().slice(0, 10)
    const base = this.db.prepare("SELECT max(at) AS at FROM hk_watch_snapshots WHERE subject LIKE 'season:%' AND at <= ?").get(from) as { at: string | null }
    const latest = this.db.prepare("SELECT max(at) AS at FROM hk_watch_snapshots WHERE subject LIKE 'season:%' AND at <= ?").get(today) as { at: string | null }
    if (!base.at || !latest.at || base.at === latest.at)
      return {
        window: null,
        rows: [],
        note: `Trending needs ${days} days of daily snapshots; collecting since ${(this.db.prepare("SELECT min(at) AS at FROM hk_watch_snapshots WHERE subject LIKE 'season:%'").get() as { at: string | null }).at ?? 'today'}.`
      }
    const rows = this.db
      .prepare("SELECT a.subject, a.data AS now, b.data AS before FROM hk_watch_snapshots a JOIN hk_watch_snapshots b ON b.subject = a.subject AND b.at = ? WHERE a.at = ? AND a.subject LIKE 'season:%'")
      .all(base.at, latest.at) as { subject: string; now: string; before: string }[]
    const out = rows
      .map((r) => {
        const n = J<{ gp: number; g: number; pts: number }>(r.now, { gp: 0, g: 0, pts: 0 })
        const b = J<{ gp: number; g: number; pts: number }>(r.before, { gp: 0, g: 0, pts: 0 })
        return { subject: r.subject, gp: (n.gp ?? 0) - (b.gp ?? 0), pts: (n.pts ?? 0) - (b.pts ?? 0), g: (n.g ?? 0) - (b.g ?? 0) }
      })
      .filter((r) => r.gp >= 3 && r.pts > 0)
      .sort((a, b) => b.pts - a.pts || b.pts / b.gp - a.pts / a.gp)
      .slice(0, limit)
      .map((r) => {
        const [, league, id] = r.subject.split(':')
        const who =
          league === 'NHL'
            ? (this.db.prepare('SELECT id, full_name AS name, team, headshot FROM hk_players WHERE id = ?').get(Number(id)) as Row | undefined)
            : (this.db.prepare("SELECT player_id AS id, full_name AS name, team_key AS team, headshot, league || ':' || ext_id AS extKey FROM hk_league_players WHERE league = ? AND ext_id = ?").get(league, id) as
                Row | undefined)
        return { ...r, league, ...(who ?? { name: r.subject }) }
      })
    return { window: { from: base.at, to: latest.at }, rows: out, note: `Points gained between the daily snapshots of ${base.at} and ${latest.at} (minimum 3 games).` }
  }
  /** Prospects whose latest season (≥10 games) improved most on the season before, in points per game. */
  trendingProspects(limit = 8) {
    const rows = this.db.prepare('SELECT id, full_name AS name, is_prospect_of AS org, position, headshot FROM hk_players WHERE is_prospect_of IS NOT NULL').all() as Row[]
    const out = rows
      .map((p) => {
        const s = this.d.base
          .careerSeasons(Number(p.id))
          .filter((x) => x.league !== 'NHL' && x.gp >= 10)
          .sort((a, b) => b.season - a.season)
        if (s.length < 2 || s[0].season !== s[1].season + 10001) return null
        const cur = s[0].pts / s[0].gp
        const prev = s[1].pts / s[1].gp
        return { ...p, league: s[0].league, season: seasonLabel(s[0].season), ppg: cur, prevPpg: prev, change: prev > 0 ? (cur - prev) / prev : null }
      })
      .filter((x): x is NonNullable<typeof x> => !!x && x.change !== null && x.change > 0.25)
      .sort((a, b) => (b.change ?? 0) - (a.change ?? 0))
    return out.slice(0, limit)
  }
}
const numOrNull = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v))
