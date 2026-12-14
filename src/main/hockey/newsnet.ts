// HOCKEY NEWS NETWORK AND DAILY BRIEFING — headlines from published RSS feeds of established outlets
// (read as feeds, not scraped), each classified by topic and by reliability:
//   official    — JARVIS's own official data (roster changes detected from NHL rosters),
//   credible    — reporting by an established outlet,
//   rumour      — the outlet itself frames it as a report, rumour or speculation.
// Rumoured trades are checked against official roster changes. Injury news is gathered per player and
// team (as reported; the NHL publishes no injury feed). Tone is a word-count score, labelled as such.
// The daily briefing assembles results, standings moves, transactions, watchlist alerts, discoveries,
// injuries and news, filtered by the user's leagues, teams and players.
import type Database from 'better-sqlite3'
import Parser from 'rss-parser'
import type { HockeyHttp } from './providers'
import { SourceError } from './providers'
import type { HockeyService } from './service'

type Row = Record<string, unknown>
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}
const DAY = 86400_000

export const NEWS_FEEDS: { id: string; name: string; url: string }[] = process.env.JARVIS_HOCKEY_FEEDS
  ? process.env.JARVIS_HOCKEY_FEEDS.split(',').map((u, i) => ({ id: `feed${i}`, name: `Feed ${i + 1}`, url: u }))
  : process.env.JARVIS_USER_DATA
    ? [] // isolated test profiles never read the real feeds
    : [
        { id: 'espn', name: 'ESPN', url: 'https://www.espn.com/espn/rss/nhl/news' },
        { id: 'sportsnet', name: 'Sportsnet', url: 'https://www.sportsnet.ca/hockey/nhl/feed/' },
        { id: 'thn', name: 'The Hockey News', url: 'https://thehockeynews.com/.rss/full/' },
        { id: 'cbs', name: 'CBS Sports', url: 'https://www.cbssports.com/rss/headlines/nhl/' }
      ]

const CATEGORIES: [string, RegExp][] = [
  ['injury', /injur|day-to-day|week-to-week|\bLTIR\b|injured reserve|out (?:for|indefinitely)|surgery|concussion|upper-body|lower-body|sidelined/i],
  ['trade', /\btrad(?:e|es|ed|ing)\b|\bacquir(?:e|es|ed|ing)\b|\bdeal (?:for|with)\b/i],
  ['signing', /\bsign(?:s|ed|ing)?\b|extension|contract|free agen/i],
  ['transaction', /\brecall(?:s|ed)?\b|\bassign(?:s|ed)?\b|waivers?|placed on|activated|claimed|loaned/i],
  ['coaching', /\bcoach(?:es|ing)?\b|fired|behind the bench|general manager|\bGM\b/i],
  ['draft', /\bdraft|prospect|world junior|\bWJC\b|\bCHL\b|\bOHL\b|\bWHL\b|\bQMJHL\b|\bNCAA\b/i],
  ['international', /\bIIHF\b|olympic|world championship|4 nations|national team/i]
]
const RUMOUR = /rumou?r|reportedly|\bsources?\b(?: say| said| tell| indicate)?|could be|linked to|interest(?:ed)? in|expected to|considering|\binsider\b|per (?:a|the) report|hearing that|speculat/i
const POS = /\b(win|wins|won|record|best|great|strong|return(?:s|ed)?|healthy|extension|star|historic|milestone|surge|streak|breakout)\b/gi
const NEG = /\b(loss|lose|lost|injur\w*|out|struggl\w*|worst|fired|suspend\w*|slump|surgery|concussion|benched|scratch\w*|fine[ds]?)\b/gi

/** Topic, reliability and word-count tone of a headline (pure; tested). */
export function classify(title: string, summary = ''): { category: string; reliability: 'credible' | 'rumour'; tone: number } {
  const t = `${title} ${summary}`
  const category = CATEGORIES.find(([, re]) => re.test(t))?.[0] ?? 'general'
  const pos = (t.match(POS) ?? []).length
  const neg = (t.match(NEG) ?? []).length
  return { category, reliability: RUMOUR.test(t) ? 'rumour' : 'credible', tone: pos + neg ? (pos - neg) / (pos + neg) : 0 }
}

export class HockeyNews {
  private parser = new Parser({ timeout: 15000 })
  constructor(private d: { db: Database.Database; http: HockeyHttp; base: HockeyService; feeds?: { id: string; name: string; url: string }[] }) {}
  private get db() {
    return this.d.db
  }

  async sync(): Promise<string> {
    const teams = this.db.prepare('SELECT abbrev, name FROM hk_teams').all() as { abbrev: string; name: string }[]
    const nick = teams.map((t) => ({
      abbrev: t.abbrev,
      keys: [
        t.name,
        t.name.split(' ').slice(-1)[0],
        ...(t.name.includes('Maple Leafs') ? ['Leafs'] : []),
        ...(t.name.includes('Red Wings') ? ['Red Wings'] : []),
        ...(t.name.includes('Blue Jackets') ? ['Blue Jackets'] : []),
        ...(t.name.includes('Golden Knights') ? ['Golden Knights'] : [])
      ]
    }))
    // Players JARVIS can name with confidence: rostered NHL players and anyone watched or followed.
    const players = this.db
      .prepare(
        "SELECT id, full_name FROM hk_players WHERE team IS NOT NULL OR id IN (SELECT player_id FROM hk_watch_items WHERE player_id IS NOT NULL) OR CAST(id AS TEXT) IN (SELECT ref FROM hk_follows WHERE kind = 'player')"
      )
      .all() as { id: number; full_name: string }[]
    const ins = this.db.prepare('INSERT OR IGNORE INTO hk_news (url, title, source, published, summary, category, reliability, teams, players, tone, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    let added = 0
    let ok = 0
    const feeds = this.d.feeds ?? NEWS_FEEDS
    for (const f of feeds) {
      try {
        const r = await this.d.http.get(`news:${f.id}`, f.url, 30 * 60_000, 'text')
        const feed = await this.parser.parseString(String(r.body))
        ok++
        this.db.transaction(() => {
          for (const it of feed.items.slice(0, 40)) {
            if (!it.link || !it.title) continue
            const summary = String(it.contentSnippet ?? it.content ?? '')
              .replace(/\s+/g, ' ')
              .slice(0, 600)
            const c = classify(it.title, summary)
            const text = `${it.title} ${summary}`
            const tm = nick.filter((t) => t.keys.some((k) => k.length > 3 && new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text))).map((t) => t.abbrev)
            const pl = players.filter((p) => text.includes(p.full_name)).map((p) => ({ id: p.id, name: p.full_name }))
            added += ins.run(
              it.link,
              it.title.slice(0, 300),
              f.name,
              it.isoDate ?? null,
              summary,
              c.category,
              c.reliability,
              JSON.stringify([...new Set(tm)]),
              JSON.stringify(pl.slice(0, 10)),
              c.tone,
              r.retrievedAt
            ).changes
          }
        })()
      } catch (e) {
        if (!(e instanceof SourceError))
          this.db
            .prepare(
              "INSERT INTO hk_sources (id, status, detail, last_error, calls) VALUES (?, 'error', ?, ?, 1) ON CONFLICT(id) DO UPDATE SET status = 'error', last_error = excluded.last_error, calls = hk_sources.calls + 1"
            )
            .run(`news:${f.id}`, 'unreadable feed', e instanceof Error ? e.message.slice(0, 200) : 'unreadable feed')
      }
    }
    this.verify()
    this.db.prepare('DELETE FROM hk_news WHERE published < ?').run(new Date(this.d.base.now().getTime() - 60 * DAY).toISOString())
    return `news (${added} new items from ${ok} of ${feeds.length} feeds)`
  }

  /** Rumoured or reported trades checked against official roster changes after publication. */
  verify(): number {
    let n = 0
    const items = this.db
      .prepare("SELECT id, published, players, category, reliability FROM hk_news WHERE category IN ('trade', 'signing', 'transaction') AND (verification IS NULL OR verification LIKE 'Not confirmed%')")
      .all() as Row[]
    for (const it of items) {
      const pl = J<{ id: number; name: string }[]>(it.players, [])
      if (!pl.length) continue
      const tx = this.db
        .prepare(`SELECT player_name, from_team, to_team, detected_at FROM hk_transactions WHERE player_id IN (${pl.map(() => '?').join(',')}) AND detected_at >= ? ORDER BY id LIMIT 1`)
        .get(...pl.map((p) => p.id), String(it.published ?? '1970')) as Row | undefined
      const v = tx
        ? `Confirmed by the official NHL roster: ${tx.player_name} moved ${tx.from_team} → ${tx.to_team} (detected ${String(tx.detected_at).slice(0, 10)}).`
        : it.category === 'trade'
          ? 'Not confirmed by official NHL rosters yet.'
          : null
      if (v) n += this.db.prepare('UPDATE hk_news SET verification = ? WHERE id = ?').run(v, it.id).changes
    }
    return n
  }

  list(o: { category?: string; reliability?: string; team?: string; player?: number; limit?: number } = {}) {
    const rows = this.db
      .prepare('SELECT * FROM hk_news WHERE (? IS NULL OR category = ?) AND (? IS NULL OR reliability = ?) ORDER BY published DESC LIMIT 400')
      .all(o.category ?? null, o.category ?? null, o.reliability ?? null, o.reliability ?? null) as Row[]
    return rows
      .map((r): Row => ({ ...r, teams: J<string[]>(r.teams, []), players: J<{ id: number; name: string }[]>(r.players, []) }))
      .filter((r) => (!o.team || (r.teams as string[]).includes(o.team)) && (!o.player || (r.players as { id: number }[]).some((p) => p.id === o.player)))
      .slice(0, o.limit ?? 60)
  }
  /** Injury news by player (as reported by outlets; not an official injury list). */
  injuries(days = 14) {
    const since = new Date(this.d.base.now().getTime() - days * DAY).toISOString()
    const rows = this.list({ category: 'injury', limit: 200 }).filter((r) => String(r.published ?? '') >= since)
    const by = new Map<string, Row[]>()
    for (const r of rows)
      for (const p of (r.players as { id: number; name: string }[]).length ? (r.players as { id: number; name: string }[]) : [{ id: 0, name: '' }])
        if (p.id) by.set(`${p.id}|${p.name}`, [...(by.get(`${p.id}|${p.name}`) ?? []), r])
    return {
      players: [...by.entries()].map(([k, items]) => ({ id: Number(k.split('|')[0]), name: k.split('|')[1], latest: items[0], reports: items.length })),
      unmatched: rows.filter((r) => !(r.players as unknown[]).length).slice(0, 15),
      note: 'From outlets’ reporting in the last two weeks. The NHL publishes no injury feed, so this is not an official availability list.'
    }
  }

  // ---------------------------------------------------------------- daily briefing
  prefs(): { leagues: string[]; teams: string[]; players: number[] } {
    return J(this.d.base.kv('briefingPrefs'), { leagues: [], teams: [], players: [] })
  }
  setPrefs(p: { leagues: string[]; teams: string[]; players: number[] }): void {
    this.d.base.setKv('briefingPrefs', JSON.stringify(p))
  }
  briefing() {
    const now = this.d.base.now().getTime()
    const since = new Date(now - DAY).toISOString()
    const p = this.prefs()
    const followedTeams = new Set([...p.teams, ...(this.db.prepare("SELECT ref FROM hk_follows WHERE kind = 'team'").all() as { ref: string }[]).map((r) => r.ref)])
    const leagueOk = (l: string) => !p.leagues.length || p.leagues.includes(l)
    const teamOk = (...ts: string[]) => !followedTeams.size || ts.some((t) => followedTeams.has(t))
    const results = (this.db.prepare("SELECT * FROM hk_games WHERE state = 'final' AND start >= ? ORDER BY start DESC").all(new Date(now - 30 * 3600_000).toISOString()) as Row[]).filter((g) => leagueOk(String(g.league)))
    const upcoming = (
      this.db.prepare("SELECT * FROM hk_games WHERE state != 'final' AND start >= ? AND start <= ? ORDER BY start").all(new Date(now - 3600_000).toISOString(), new Date(now + DAY).toISOString()) as Row[]
    ).filter((g) => leagueOk(String(g.league)))
    // Standings movers: rank changes in the NHL over the last week (from daily standings snapshots).
    const days = (this.db.prepare('SELECT DISTINCT day FROM hk_standings ORDER BY day DESC').all() as { day: string }[]).map((r) => r.day)
    const latest = days[0]
    const week = days.find((d) => Date.parse(d) <= Date.parse(latest ?? '') - 6 * DAY)
    const rank = (day: string) => {
      const rows = (this.db.prepare('SELECT team, payload FROM hk_standings WHERE day = ?').all(day) as { team: string; payload: string }[]).map((r) => ({
        team: r.team,
        ...J<{ pts: number; pointPct: number }>(r.payload, { pts: 0, pointPct: 0 })
      }))
      rows.sort((a, b) => b.pts - a.pts || b.pointPct - a.pointPct)
      return new Map(rows.map((r, i) => [r.team, { rank: i + 1, pts: r.pts }]))
    }
    const movers =
      latest && week
        ? (() => {
            const a = rank(week)
            const b = rank(latest)
            return [...b.entries()]
              .map(([team, v]) => ({ team, from: a.get(team)?.rank ?? null, to: v.rank, pts: v.pts }))
              .filter((m) => m.from !== null && Math.abs(m.from - m.to) >= 3)
              .sort((x, y) => Math.abs(y.from! - y.to) - Math.abs(x.from! - x.to))
              .slice(0, 6)
          })()
        : []
    const transactions = this.db.prepare('SELECT * FROM hk_transactions WHERE detected_at >= ? ORDER BY id DESC LIMIT 20').all(since) as Row[]
    const alerts = this.db.prepare("SELECT * FROM hk_findings WHERE kind LIKE 'watch:%' AND at >= ? ORDER BY importance DESC, id DESC LIMIT 10").all(since) as Row[]
    const discoveries = this.db.prepare('SELECT id, title, kind, score FROM hk_discoveries WHERE at >= ? ORDER BY score DESC LIMIT 6').all(since) as Row[]
    const news = this.list({ limit: 200 }).filter((n) => String(n.published ?? '') >= since && (!followedTeams.size || !(n.teams as string[]).length || teamOk(...(n.teams as string[]))))
    const prio = ['trade', 'injury', 'signing', 'transaction', 'coaching', 'draft', 'international', 'general']
    news.sort((a, b) => prio.indexOf(String(a.category)) - prio.indexOf(String(b.category)))
    return {
      date: new Date(now).toISOString().slice(0, 10),
      prefs: p,
      results: results.filter((g) => g.league !== 'NHL' || teamOk(String(g.home), String(g.away)) || !followedTeams.size).slice(0, 16),
      upcoming: upcoming.slice(0, 16),
      movers,
      transactions,
      alerts,
      discoveries,
      injuries: this.injuries(2).players.slice(0, 8),
      news: news.slice(0, 12),
      note: 'Official = from official data (NHL rosters, schedules and results). Credible = established outlets’ reporting. Rumour = framed by the outlet itself as a report or speculation. Built from data JARVIS has stored; nothing is generated.'
    }
  }
}
