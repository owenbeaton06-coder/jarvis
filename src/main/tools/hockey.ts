// Hockey Intelligence tools for the conversation: players, teams, standings, prospects, the draft,
// comparisons (optionally era-adjusted), advanced analytics, trade evaluation, tactics, history and the
// user's own hockey. Every answer carries its sources and as-of time, and keeps statistics, external
// opinions and JARVIS projections apart.
import { z } from 'zod'
import { seasonLabel, TACTICS } from '@shared/hockey'
import { defineTool, type Tool, type ToolContext } from './registry'

const svc = (ctx: ToolContext) => {
  if (!ctx.hockey) throw new Error('Hockey Intelligence runs in the JARVIS Mac app.')
  return ctx.hockey.hockey
}
const when = (iso: unknown) => (iso ? new Date(String(iso)).toLocaleString() : 'unknown')

/** Resolve a player by #id or name (best match first), loading from the database. */
function resolve(ctx: ToolContext, q: string): { id: number; name: string; others: string[] } | null {
  const t = q.trim()
  if (/^#?\d{6,8}$/.test(t)) return { id: Number(t.replace('#', '')), name: t, others: [] }
  const r = svc(ctx).search(t, 8).players as { id: number; name: string; team: string | null }[]
  if (!r.length) return null
  const exact = r.find((p) => p.name.toLowerCase() === t.toLowerCase()) ?? r[0]
  return { id: exact.id, name: exact.name, others: r.filter((p) => p.id !== exact.id).map((p) => `${p.name} (#${p.id}${p.team ? `, ${p.team}` : ''})`) }
}

export const hockeyTools: Tool[] = [
  defineTool({
    name: 'hockey_player',
    description: 'A hockey player’s profile from the Hockey Intelligence database: biography, position/handedness, team, draft, current NHL season, career by season and league (junior, college, Europe, NHL), MoneyPuck advanced stats (5v5 xGF%, Corsi, PDO, points/60), the JARVIS prospect projection (labelled), scouting notes split into statistical / external / JARVIS, contracts if recorded, and sources with dates.',
    schema: z.object({ player: z.string().min(2).max(80).describe('name or NHL player id') }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey player', detail: i.player }),
    run: async (i, ctx) => {
      const r = resolve(ctx, i.player)
      if (!r) return `No player matching “${i.player}” in the hockey database yet (it fills from NHL rosters and prospects; draft-eligible players appear in the draft rankings).`
      const v = await svc(ctx).player(r.id)
      const p = v.player
      const nhl = v.seasons.filter((s) => s.game_type === 2)
      const lines = nhl.slice(-12).map((s) => `${seasonLabel(Number(s.season))} ${s.league} ${s.team}: ${s.gp ?? '—'} GP, ${s.g ?? '—'} G, ${s.a ?? '—'} A, ${s.pts ?? '—'} P${s.save_pct ? `, SV% ${Number(s.save_pct).toFixed(3)}` : ''}`)
      const adv = v.advanced.find((x) => x.situation === '5on5')
      return [
        `${p.full_name} (#${p.id}) — ${p.position ?? '?'}, shoots ${p.shoots ?? '?'}, ${p.team ?? p.is_prospect_of ? `${p.team ?? `${p.is_prospect_of} prospect`}` : 'no NHL team'}; born ${p.birth_date ?? '?'} ${p.birth_country ?? ''}${p.height_in ? `; ${Math.floor(Number(p.height_in) / 12)}'${Number(p.height_in) % 12}", ${p.weight_lb} lb` : ''}${p.draft_year ? `; drafted ${p.draft_year} by ${p.draft_team}, #${p.draft_overall} overall` : ''}.`,
        v.current ? `Current NHL season: ${v.current.gp} GP, ${v.current.g} G, ${v.current.a} A, ${v.current.pts} P (NHL, as of ${when(v.current.retrieved_at)}).` : '',
        `Career (regular season, by league):\n${lines.join('\n') || 'none recorded'}`,
        adv ? `Advanced (MoneyPuck.com, 5v5, ${seasonLabel(adv.season)}, as of ${when(adv.retrievedAt)}): xGF% ${adv.xgfPct !== null ? (adv.xgfPct * 100).toFixed(1) : '—'}, CF% ${adv.cfPct !== null ? (adv.cfPct * 100).toFixed(1) : '—'}, PDO ${adv.pdo?.toFixed(1) ?? '—'}, points/60 ${adv.p60?.toFixed(2) ?? '—'}, ${adv.toiMin.toFixed(0)} min.` : 'No advanced stats for this player (MoneyPuck covers NHL players only).',
        v.projection.score !== null ? `JARVIS projection (a model, not a scouting opinion): ${v.projection.explain}` : '',
        v.notes.external.length ? `External scouting notes: ${v.notes.external.map((n) => `${n.title} — ${n.source}${n.url ? ` (${n.url})` : ''}`).join('; ')}` : 'No external scouting reports stored.',
        v.contracts.length ? `Contract (source: ${v.contracts[0].source}): $${v.contracts[0].cap_hit}M × ${v.contracts[0].years} yr.` : 'Contract: not recorded (no contract data source is connected).',
        (() => {
          try {
            const x = ctx.hockey!.global.profileExtras(r.id)
            const intl = x.international.map((s) => `${seasonLabel(Number(s.season))} ${s.leagueName}: ${s.gp} GP, ${s.pts ?? '—'} P`)
            const aw = x.awards.map((a) => `${a.trophy} (${seasonLabel(Number(a.season))})`)
            const moves = x.transfers.filter((t) => t.crossLeague).map((t) => `${seasonLabel(t.season)}: ${t.from} → ${t.to}`)
            return [
              `Status: ${x.identity.status}${x.identity.age !== null ? `, age ${x.identity.age}` : ''}.`,
              intl.length ? `International: ${intl.join('; ')}` : '',
              aw.length ? `Awards (NHL): ${aw.join(', ')}` : '',
              moves.length ? `League moves: ${moves.join('; ')}` : ''
            ]
              .filter(Boolean)
              .join('\n')
          } catch {
            return ''
          }
        })(),
        (() => {
          const run = ctx.hockey!.scouting.runs(r.id, 1)[0]
          return run?.summary ? `Latest AI scouting evaluation (${String(run.at).slice(0, 10)}; AI-written from database evidence): ${run.summary}` : ''
        })(),
        r.others.length ? `Other matches: ${r.others.join(', ')}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    }
  }),
  defineTool({
    name: 'hockey_compare',
    description: 'Compare 2–4 hockey players: NHL career totals and points per game, best season, 5v5 advanced stats and JARVIS projections. With era_adjust, points are scaled to a common scoring environment (approximation, explained).',
    schema: z.object({ players: z.array(z.string().min(2).max(80)).min(2).max(4), era_adjust: z.boolean().optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Compare players', detail: i.players.join(' vs ') }),
    run: async (i, ctx) => {
      const ids = i.players.map((p) => resolve(ctx, p))
      const missing = i.players.filter((_, k) => !ids[k])
      if (missing.length) return `Not found in the hockey database: ${missing.join(', ')}.`
      const c = await svc(ctx).compare(ids.map((x) => x!.id), { eraAdjust: !!i.era_adjust })
      return [...c.rows.map((r) => `${r.name} (${r.position}): ${r.nhl.gp} NHL GP, ${r.nhl.g} G, ${r.nhl.a} A, ${r.nhl.pts} P (${r.ppg?.toFixed(2) ?? '—'}/GP)${r.adjustedPpg !== null ? `; era-adjusted ${r.adjustedPpg.toFixed(2)}/GP${r.adjustmentComplete ? '' : ' (some seasons unadjusted)'}` : ''}${r.best ? `; best season ${seasonLabel(Number(r.best.season))}: ${r.best.pts} P in ${r.best.gp}` : ''}${r.advanced ? `; 5v5 xGF% ${r.advanced.xgfPct !== null ? (r.advanced.xgfPct * 100).toFixed(1) : '—'}` : ''}`), `Method: ${c.method}`].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_prospects',
    description: 'Prospects in NHL organisations ranked by the JARVIS projection (NHL-equivalent production adjusted for age — a statistical model, not scouting), with filters: position (F, C, L, R, D, G), shoots (L/R), league (OHL, WHL, QMJHL, NCAA, SHL, Liiga, KHL…), team, and flag: sleeper, breakout, underrated, overrated.',
    schema: z.object({ position: z.enum(['F', 'C', 'L', 'R', 'D', 'G']).optional(), shoots: z.enum(['L', 'R']).optional(), league: z.string().max(40).optional(), team: z.string().max(3).optional(), flag: z.enum(['sleeper', 'breakout', 'underrated', 'overrated']).optional(), limit: z.number().int().min(1).max(40).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey prospects', detail: [i.position, i.shoots && `shoots ${i.shoots}`, i.league, i.team, i.flag].filter(Boolean).join(', ') }),
    run: async (i, ctx) => {
      const r = svc(ctx).prospects({ ...i, team: i.team?.toUpperCase(), limit: i.limit ?? 15 })
      if (!r.rows.length) return `No prospects match (${r.total} ranked in total; ${r.unranked} without a usable season). The database fills as the research job loads profiles.`
      return [...r.rows.map((p) => `#${(p as { jarvisRank?: number }).jarvisRank} ${p.name} (${p.position}, ${p.shoots ?? '?'}; ${p.org}${p.draftOverall ? `, drafted #${p.draftOverall} ${p.draftYear}` : ', undrafted/signed'})${p.latest ? ` — ${p.latest.pts} P in ${p.latest.gp} GP, ${p.latest.league} ${seasonLabel(p.latest.season)}` : ''}; projection ${p.projection.nhle82?.toFixed(1)} NHLe pts/82${(p as { flag?: string }).flag ? ` [${(p as { flag?: string }).flag}]` : ''}${p.breakout ? ` [breakout +${Math.round((p.ppgChange ?? 0) * 100)}%]` : ''}`), `Method: ${r.method}`].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_draft',
    description: 'The NHL draft: NHL Central Scouting rankings for the upcoming draft (external opinion, dated), eligibility, a labelled JARVIS mock draft, or a past draft class with how the picks turned out (year).',
    schema: z.object({ year: z.number().int().min(1963).max(2100).optional(), view: z.enum(['rankings', 'mock', 'class']).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'NHL draft', detail: `${i.view ?? 'rankings'} ${i.year ?? ''}` }),
    run: async (i, ctx) => {
      if (i.view === 'class' && i.year) {
        const c = svc(ctx).draftClass(i.year)
        return c.picks.length ? [...c.picks.slice(0, 40).map((p) => `#${p.overall} ${p.team}: ${p.name} (${p.position}, ${p.amateur_club} ${p.amateur_league}) — NHL ${p.nhlGp ?? '—'} GP, ${p.nhlPts ?? '—'} P`), c.note].join('\n') : `No ${i.year} draft picks stored.`
      }
      const d = svc(ctx).draft(i.year)
      if (i.view === 'mock' && !d.mock.length) return d.notice ?? `No mock draft: no Central Scouting rankings for the ${d.upcoming} draft yet.`
      if (i.view === 'mock') return [...d.mock.map((m) => `${m.pick}. ${m.team}: ${m.prospect ? `${m.prospect.name} (${m.prospect.position}, ${m.prospect.club}, ${m.prospect.league})` : '—'}`), `Method: ${d.method}`].join('\n')
      const lists = Object.entries(d.lists).map(([cat, rows]) => `${cat.replace(/-/g, ' ')}:\n${rows.slice(0, 15).map((r) => `  ${r.final_rank ?? r.midterm_rank}. ${r.name} (${r.position}, shoots ${r.shoots}, ${r.club} — ${r.league}, ${r.country})`).join('\n')}`)
      return lists.length ? [...(d.notice ? [d.notice] : []), `${d.year} NHL Draft — NHL Central Scouting rankings as of ${d.day} (external opinion):`, ...lists].join('\n') : `No Central Scouting rankings stored for ${d.year} yet.`
    }
  }),
  defineTool({
    name: 'hockey_team',
    description: 'An NHL team: roster with this season’s stats, the organisation’s prospects, season-by-season record, and its statistical weaknesses (areas in the league’s bottom third, with the numbers). Team: 3-letter abbreviation (TOR, EDM…).',
    schema: z.object({ team: z.string().min(2).max(3) }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey team', detail: i.team }),
    run: async (i, ctx) => {
      const t = svc(ctx).team(i.team.toUpperCase())
      const top = t.roster.filter((p) => p.position !== 'G').slice(0, 10).map((p) => `${p.name} (${p.position}) ${p.gp ?? 0} GP ${p.pts ?? 0} P`)
      const g = t.roster.filter((p) => p.position === 'G').map((p) => `${p.name} ${p.gp ?? 0} GP${p.sv ? ` SV% ${Number(p.sv).toFixed(3)}` : ''}`)
      return [`${t.team.name}`, `Top skaters: ${top.join('; ')}`, `Goalies: ${g.join('; ') || '—'}`, `Weaknesses: ${t.weaknesses.map((w) => `${w.area} ${w.value} (${w.rank}/${w.of})`).join('; ') || 'none in the bottom third'}`, `Prospects: ${t.prospects.length}`, `Method: ${t.method}`].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_standings',
    description: 'Current NHL standings (official, with the date they are from).',
    schema: z.object({}),
    risk: 'safe',
    category: 'hockey',
    describe: () => ({ title: 'NHL standings', detail: '' }),
    run: async (_i, ctx) => {
      const s = svc(ctx).standings()
      if (!s.rows.length) return 'No standings stored yet: the hockey research job has not run.'
      return [`NHL standings, ${s.day} (as of ${when(s.asOf)}${s.stale ? ' — not current' : ''}):`, ...s.rows.map((r, k) => `${k + 1}. ${r.team} ${r.pts} pts (${r.w}-${r.l}-${r.otl}, ${r.gp} GP) ${r.division}`)].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_analytics',
    description: 'League leaders for an advanced stat (MoneyPuck 5v5, this season, minimum ice time): xgfPct (expected goals share), cfPct (Corsi), ffPct (Fenwick), pdo, p60 (points per 60), ixG (individual expected goals), hdcfPct (high-danger share). Includes how each is calculated.',
    schema: z.object({ metric: z.enum(['xgfPct', 'cfPct', 'ffPct', 'pdo', 'p60', 'ixG', 'hdcfPct']), position: z.enum(['F', 'D']).optional(), limit: z.number().int().min(1).max(30).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey analytics', detail: i.metric }),
    run: async (i, ctx) => {
      const r = svc(ctx).analytics(i.metric, { position: i.position, limit: i.limit ?? 15 })
      if (!r.rows.length) return 'No advanced stats stored yet (MoneyPuck data loads with the hockey research job).'
      const fmt = (v: number) => (i.metric === 'p60' || i.metric === 'ixG' ? v.toFixed(2) : i.metric === 'pdo' ? v.toFixed(1) : `${(v * 100).toFixed(1)}%`)
      return [`${r.metric?.label} — ${r.metric?.formula}${r.metric?.note ? ` (${r.metric.note})` : ''}`, ...r.rows.map((x, k) => `${k + 1}. ${x.name} (${x.team}, ${x.position}) ${fmt(x.value!)} in ${x.toiMin.toFixed(0)} min`), `Source: ${r.source}, as of ${when(r.asOf)}.`].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_trade',
    description: 'Evaluate a proposed NHL trade: each side’s players (names) and draft picks; returns JARVIS’s value model per asset, cap implications when contracts are known, arguments for each side, risks and uncertainty. Analysis only.',
    schema: z.object({ team_a: z.string().min(2).max(3), players_a: z.array(z.string()).max(6).default([]), picks_a: z.array(z.object({ year: z.number().int(), round: z.number().int().min(1).max(7) })).max(6).default([]), team_b: z.string().min(2).max(3), players_b: z.array(z.string()).max(6).default([]), picks_b: z.array(z.object({ year: z.number().int(), round: z.number().int().min(1).max(7) })).max(6).default([]) }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Evaluate trade', detail: `${i.team_a} ↔ ${i.team_b}` }),
    run: async (i, ctx) => {
      const ids = (names: string[]) => names.map((n) => resolve(ctx, n)?.id).filter((x): x is number => !!x)
      const mk = (team: string, names: string[], picks: { year: number; round: number }[]) => ({ team: team.toUpperCase(), playerIds: ids(names), players: ids(names).map((id) => ({ id, name: '', position: '', age: null, gp: 0, pts: 0, toiSec: 0, xgfPct: null, savePct: null, capHit: null, years: null })), picks: picks.map((p) => ({ ...p, expectedOverall: null })) })
      const e = await svc(ctx).trade(mk(i.team_a, i.players_a, i.picks_a), mk(i.team_b, i.players_b, i.picks_b))
      return [`Verdict: ${e.verdict}`, ...e.sides.map((s) => `${s.team} gives: ${s.items.map((x) => `${x.label} (${x.value.toFixed(0)}: ${x.detail})`).join('; ') || 'nothing'}`), `For ${i.team_a.toUpperCase()}: ${e.forA.join(' ') || '—'}`, `For ${i.team_b.toUpperCase()}: ${e.forB.join(' ') || '—'}`, `Risks: ${e.risks.join(' ') || '—'}`, `Method: ${e.method}`].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_tactic',
    description: `Explain a hockey tactic or system with a rink diagram in the Hockey Intelligence Centre. Library: ${TACTICS.map((t) => `${t.id} (${t.name})`).join(', ')}. For other systems, explain from general hockey knowledge and say it is not in the library.`,
    schema: z.object({ tactic: z.string().min(2).max(60) }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey tactic', detail: i.tactic }),
    run: async (i, ctx) => {
      const q = i.tactic.toLowerCase()
      const t = TACTICS.find((x) => x.id === q || x.name.toLowerCase().includes(q) || q.includes(x.id))
      if (!t) return `“${i.tactic}” is not in JARVIS’s tactical library (${TACTICS.map((x) => x.name).join(', ')}). Explain it from general knowledge and say so.`
      ctx.emit({ type: 'navigate', target: 'view:hockey', tab: `tactics:${t.id}` })
      return [`${t.name} (${t.phase}) — ${t.summary}`, `How: ${t.how.join('; ')}`, `Strengths: ${t.strengths.join('; ')}`, `Weaknesses: ${t.weaknesses.join('; ')}`, 'The diagram is open in the Hockey Intelligence Centre (illustrative positions).'].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_history',
    description: 'Hockey history questions: JARVIS’s stored records (past drafts, seasons, players) plus cited web research (Hockey-Reference, NHL Records, IIHF and others) when a web-search key is configured.',
    schema: z.object({ question: z.string().min(3).max(200) }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey history', detail: i.question }),
    run: async (i, ctx) => {
      const h = await svc(ctx).history(i.question)
      const local = [...(h.local.picks as { year: number; overall: number; team: string; name: string }[]).map((p) => `${p.year} draft #${p.overall} ${p.team}: ${p.name}`), ...(h.local.players as { name: string; team: string | null }[]).slice(0, 5).map((p) => `${p.name}${p.team ? ` (${p.team})` : ''}`)]
      return [local.length ? `Stored records: ${local.join('; ')}` : 'No stored records match.', ...h.web.map((w, k) => `[${k + 1}] ${w.title} — ${w.url}${w.published ? ` (${w.published.slice(0, 10)})` : ''}\n${w.content.slice(0, 500)}`), h.note ?? 'Cite the web sources by number; they are external and may disagree.'].join('\n\n')
    }
  }),
  defineTool({
    name: 'hockey_my_hockey',
    description: 'The user’s own hockey: profile (team, league, position, style), logged games, development goals and footage reviews. Use for coaching questions about their game; never assume anything they have not recorded.',
    schema: z.object({}),
    risk: 'safe',
    category: 'hockey',
    describe: () => ({ title: 'My hockey', detail: '' }),
    run: async (_i, ctx) => {
      const m = svc(ctx).me()
      if (!m.profile && !m.games.length) return 'The user has not set up a personal hockey profile (Hockey Intelligence → Development). Ask rather than assume.'
      return [svc(ctx).personalContext(), ...m.games.slice(0, 8).map((g) => `${g.date} vs ${g.opponent || '?'}: ${g.goals ?? 0} G ${g.assists ?? 0} A ${g.shots ?? '?'} S${g.notes ? ` — ${g.notes}` : ''}`), ...m.reports.slice(0, 3).map((r) => `Footage review ${String(r.at).slice(0, 10)}: ${r.title}`)].filter(Boolean).join('\n')
    }
  }),
  defineTool({
    name: 'hockey_record_game',
    description: 'Record one of the user’s own hockey games in their personal hockey log (only what they state).',
    schema: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), opponent: z.string().max(80).optional(), goals: z.number().int().min(0).max(20).optional(), assists: z.number().int().min(0).max(20).optional(), shots: z.number().int().min(0).max(60).optional(), result: z.string().max(20).optional(), notes: z.string().max(1000).optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'hockey',
    describe: (i) => ({ title: 'Log my hockey game', detail: `${i.date} vs ${i.opponent ?? '?'}` }),
    run: async (i, ctx) => `Game logged (#${svc(ctx).addGame(i)}).`
  }),
  defineTool({
    name: 'hockey_league',
    description:
      'A hockey league or competition from the global registry (NHL, AHL, ECHL, OHL, WHL, QMJHL, NCAA, USHL, BCHL, NAHL, KHL, VHL, MHL, SHL, HockeyAllsvenskan, Liiga, Mestis, DEL, Swiss NL, Czech and Slovak Extraliga, ICE Hockey League, IIHF World Championship, World Juniors, Olympics…): country, level, quality factor, data coverage and what is missing, standings, scoring leaders, recent results and upcoming games where a feed is connected, and NHL-database players who played there. Without a league: the list of competitions and which have live data.',
    schema: z.object({ league: z.string().max(60).optional().describe('league id or name, e.g. LIIGA, SHL, KHL, World Juniors') }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey league', detail: i.league ?? 'all' }),
    run: async (i, ctx) => {
      const g = ctx.hockey!.global
      if (!i.league) {
        const all = g.leagues()
        return `${all.length} competitions. With a live data feed: ${
          all
            .filter((l) => l.connected)
            .map((l) => l.short)
            .join(', ') || 'none'
        }. Needing a league-issued key: ${all
          .filter((l) => l.provider === 'hockeytech' && !l.connected)
          .map((l) => l.short)
          .join(', ')}. The rest have identity data and NHL-database career records only.`
      }
      const id = g.idOf(i.league) ?? g.registry().find((l) => l.name.toLowerCase().includes(i.league!.toLowerCase()))?.id
      if (!id) return `No competition matching “${i.league}” in the registry.`
      const v = g.league(id)
      const l = v.league
      return [
        `${l.name} (${l.countryName}; ${l.level}${l.tier ? `, tier ${l.tier}` : ''}). Data: ${l.status}`,
        v.nhleNote,
        v.missing.length ? `Not available: ${v.missing.join(', ')}.` : '',
        v.standings.length
          ? `Standings ${v.season}: ${(v.standings as Record<string, unknown>[])
              .slice(0, 8)
              .map((s, k) => `${s.rank ?? k + 1}. ${s.name ?? s.team_key} ${s.pts} pts (${s.gp} GP)`)
              .join('; ')}`
          : '',
        v.scorers.length
          ? `Scoring leaders: ${(v.scorers as Record<string, unknown>[])
              .slice(0, 6)
              .map((p) => `${p.name} ${p.pts} P in ${p.gp} GP`)
              .join('; ')}`
          : '',
        v.results.length
          ? `Recent results: ${(v.results as Record<string, unknown>[])
              .slice(0, 5)
              .map((r) => `${String(r.start).slice(0, 10)} ${r.away_name ?? r.away} ${r.away_score}–${r.home_score} ${r.home_name ?? r.home}`)
              .join('; ')}`
          : '',
        v.upcoming.length
          ? `Upcoming: ${(v.upcoming as Record<string, unknown>[])
              .slice(0, 5)
              .map((r) => `${String(r.start).slice(0, 16).replace('T', ' ')} UTC ${r.away_name ?? r.away} at ${r.home_name ?? r.home}`)
              .join('; ')}`
          : '',
        v.alumni.length ? `NHL-database players with seasons here (recent): ${[...new Set((v.alumni as Record<string, unknown>[]).map((a) => String(a.name)))].slice(0, 10).join(', ')}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    }
  }),
  defineTool({
    name: 'hockey_watchlist',
    description: 'The user’s hockey prospect watchlists: who is watched (priority, notes, current league/team and season line, Central Scouting rank) and the latest monitoring alerts with their evidence.',
    schema: z.object({}),
    risk: 'safe',
    category: 'hockey',
    describe: () => ({ title: 'Hockey watchlists', detail: '' }),
    run: async (_i, ctx) => {
      const w = ctx.hockey!.watch
      const lists = w.lists()
      if (!lists.length) return 'No hockey watchlists yet.'
      const alerts = w.alerts(8)
      return [
        ...lists.map(
          (l) =>
            `${l.name}: ${
              (l.items as Record<string, unknown>[])
                .map((i) => {
                  const st = i.state as { league?: string; team?: string; gp?: number; pts?: number; rank?: number } | null
                  return `${i.name} (priority ${i.priority}${st?.league ? `; ${st.league} ${st.team ?? ''} ${st.pts ?? '—'} P in ${st.gp ?? '—'} GP` : ''}${st?.rank ? `; CSS #${st.rank}` : ''}${i.notes ? `; your note: ${i.notes}` : ''})`
                })
                .join('; ') || 'empty'
            }`
        ),
        alerts.length ? `Latest alerts: ${alerts.map((a) => `${String(a.at).slice(0, 10)} ${a.title}`).join('; ')}` : 'No alerts yet.'
      ].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_watch',
    description: 'Add a hockey player to (or remove him from) the user’s prospect watchlist, with optional priority (1 high, 2 normal, 3 low) and the user’s own note. JARVIS then monitors him every research run.',
    schema: z.object({ player: z.string().min(2).max(80), remove: z.boolean().optional(), priority: z.number().int().min(1).max(3).optional(), notes: z.string().max(1000).optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'hockey',
    describe: (i) => ({ title: i.remove ? 'Stop watching a hockey player' : 'Watch a hockey player', detail: i.player }),
    run: async (i, ctx) => {
      const r = resolve(ctx, i.player)
      if (!r) return `No player matching “${i.player}” in the hockey database.`
      const w = ctx.hockey!.watch
      if (i.remove) {
        const items = w.watchedIn(`p:${r.id}`)
        for (const it of items) w.remove(it.itemId)
        return items.length ? `Stopped watching ${r.name}.` : `${r.name} was not on a watchlist.`
      }
      w.add({ kind: 'player', id: r.id }, { priority: (i.priority ?? 2) as 1 | 2 | 3, notes: i.notes })
      return `Watching ${r.name}${i.priority === 1 ? ' (high priority: alerts notify you)' : ''}. JARVIS checks him every research run.`
    }
  }),
  defineTool({
    name: 'hockey_scout',
    description:
      'Run (or read) the AI scouting department’s evaluation of a player: skating, offensive, defensive, analytics and development scouts plus a lead scout, each working only from cited database evidence (insufficient evidence is reported, not invented); disagreements and the lead’s resolution; projections recorded in the prediction tracker. Runs a new evaluation only when asked to refresh or none exists from the last 14 days.',
    schema: z.object({ player: z.string().min(2).max(80), refresh: z.boolean().optional() }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey scouting evaluation', detail: i.player }),
    run: async (i, ctx) => {
      const r = resolve(ctx, i.player)
      if (!r) return `No player matching “${i.player}” in the hockey database.`
      const S = ctx.hockey!.scouting
      let run = S.runs(r.id, 1)[0]
      if (i.refresh || !run || run.status !== 'done' || Date.now() - Date.parse(String(run.at)) > 14 * 86400_000) {
        await S.scout(r.id)
        run = S.runs(r.id, 1)[0]
      }
      const v = S.run_(Number(run.id))
      if (v.run.status !== 'done') return `The evaluation did not complete: ${v.run.error ?? v.run.status}.`
      const lines = (v.reports as Record<string, unknown>[]).map(
        (x) =>
          `${x.scoutName}: ${x.insufficient ? `insufficient evidence — ${x.uncertainty}` : `grade ${x.grade ?? '—'}/10; strengths: ${(x.strengths as string[]).join(' | ') || '—'}; weaknesses: ${(x.weaknesses as string[]).join(' | ') || '—'}; confidence ${Math.round(Number(x.confidence) * 100)}%`}`
      )
      return [
        `AI scouting evaluation of ${r.name} (${String(v.run.at).slice(0, 10)}; AI-written from database evidence, citations [E#] refer to that evidence):`,
        v.run.summary ? `Lead: ${v.run.summary}` : '',
        ...lines,
        (v.run.disagreements as unknown[]).length ? `Disagreements: ${(v.run.disagreements as { positions: string; resolution: string }[]).map((d) => `${d.positions} → ${d.resolution}`).join('; ')}` : '',
        v.predictions.length ? `Recorded predictions: ${v.predictions.map((p) => `${p.statement} (${Math.round(Number(p.confidence) * 100)}%)`).join('; ')}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    }
  }),
  defineTool({
    name: 'hockey_predictions',
    description:
      'JARVIS’s hockey prediction record: predictions for a player (or all), their outcomes once the season is over, and measured accuracy, Brier score and calibration by forecaster (each scout, the lead, the statistical baseline), league and player type.',
    schema: z.object({ player: z.string().max(80).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey predictions', detail: i.player ?? 'all' }),
    run: async (i, ctx) => {
      const P = ctx.hockey!.predictions
      const r = i.player ? resolve(ctx, i.player) : null
      if (i.player && !r) return `No player matching “${i.player}”.`
      const list = P.list({ playerId: r?.id, limit: 20 })
      const perf = P.performance()
      return [
        `Prediction record: ${perf.total} predictions, ${perf.overall.verified} verified, accuracy ${perf.overall.accuracy !== null ? `${Math.round(perf.overall.accuracy * 100)}%` : 'not yet measurable'}${perf.overall.brier !== null ? `, Brier ${perf.overall.brier.toFixed(3)}` : ''}. ${perf.note}`,
        ...list.map(
          (p) =>
            `${String(p.made_at).slice(0, 10)} [${p.by}] ${p.player_name}: ${p.statement} — ${Math.round(Number(p.confidence) * 100)}% — ${p.hit === null || p.hit === undefined ? 'open' : p.hit === 1 ? 'correct' : p.hit === 0 ? 'missed' : 'unverifiable'}${p.actual?.text ? ` (${p.actual.text})` : ''}`
        )
      ].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_video',
    description:
      'The user’s uploaded hockey footage and its on-device analysis: processing status, tracked skaters’ movement (frame units), the user’s own track recommendations, and the stated limits (no puck detection, no rink calibration).',
    schema: z.object({}),
    risk: 'safe',
    category: 'hockey',
    describe: () => ({ title: 'Hockey video', detail: '' }),
    run: async (_i, ctx) => {
      const V = ctx.hockey!.video
      const list = V.list()
      if (!list.length) return 'No hockey footage uploaded (Hockey Intelligence → Video Intelligence).'
      return list
        .slice(0, 6)
        .map((v) => {
          const d = V.detail(Number(v.id))
          const rep = d.report as { summary?: string; limits?: string[] } | null
          const me = d.me as { recommendations?: string[] } | null
          return `“${v.title}” (${v.status}${v.status !== 'done' ? `, ${v.stage}` : ''}): ${rep?.summary ?? ''}${me?.recommendations?.length ? ` Your track: ${me.recommendations.join(' ')}` : ''}${rep?.limits ? ` Limits: ${rep.limits[1]}` : ''}`
        })
        .join('\n')
    }
  }),
  defineTool({
    name: 'hockey_goalies',
    description: 'Goaltending intelligence: NHL goalies ranked by goals saved above expected (MoneyPuck), with save %, high-danger save %, rebound control and workload; or one goalie (name) with season-by-season numbers and league ranks; or several goalies compared.',
    schema: z.object({ goalies: z.array(z.string().min(2).max(80)).max(4).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Goaltending intelligence', detail: (i.goalies ?? []).join(', ') }),
    run: async (i, ctx) => {
      const I = ctx.hockey!.intel
      const all = I.goalies({ minGp: 3 })
      if (!all.rows.length) return all.note ?? 'No goalie data yet.'
      const line = (g: (typeof all.rows)[number], k: number) => `${k}. ${g.name} (${g.team}): ${g.gp} GP, sv% ${g.svPct?.toFixed(3) ?? '—'}, GSAx ${g.gsax?.toFixed(1) ?? '—'}, HD sv% ${g.hdSvPct?.toFixed(3) ?? '—'}, rebound control ${g.reboundControl?.toFixed(2) ?? '—'}, workload ${g.workload !== null ? Math.round(g.workload * 100) + '%' : '—'}`
      if (!i.goalies?.length) return [`Goaltending ${seasonLabel(Number(all.season))} (MoneyPuck), by goals saved above expected:`, ...all.rows.slice(0, 15).map((g, k) => line(g, k + 1)), all.method].join('\n')
      const out: string[] = []
      for (const q of i.goalies) {
        const r = resolve(ctx, q)
        const g = r ? all.rows.find((x) => x.id === r.id) : null
        out.push(g ? line(g, all.rows.indexOf(g) + 1) + ` (rank ${all.rows.indexOf(g) + 1} of ${all.rows.length})` : `${q}: no goalie data this season.`)
      }
      return [...out, all.method].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_similar',
    description: 'Player DNA and comparisons: a player’s playing-style fingerprint (percentiles for scoring, playmaking, shot volume and quality, physical play, puck winning, two-way impact, deployment, discipline), the most similar current NHL players by style, historical comparables (similar season at similar age in the same league, with what they became), and how his production may translate to the NHL.',
    schema: z.object({ player: z.string().min(2).max(80) }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Similar players and Player DNA', detail: i.player }),
    run: async (i, ctx) => {
      const r = resolve(ctx, i.player)
      if (!r) return `No player matching “${i.player}”.`
      const I = ctx.hockey!.intel
      const d = I.dna(r.id)
      const c = I.comparables(r.id)
      const t = I.translate(r.id)
      return [
        d.traits ? `Playing-style DNA (${seasonLabel(Number(d.season))}, percentiles vs NHL ${d.position === 'D' ? 'defencemen' : 'forwards'}): ${d.traits.map((x) => `${x.label} ${x.pct}`).join(', ')}.` : d.basic ? `Box-score DNA (${d.basic.league} ${seasonLabel(d.basic.season)}): ${d.basic.traits.map((x) => `${x.label} ${x.pct}th pct`).join(', ')}.` : 'No style data.',
        d.similar.length ? `Most similar style this season: ${d.similar.slice(0, 5).map((s) => `${s.name} (${s.similarity}% — shared: ${s.shared.join(', ') || 'overall profile'})`).join('; ')}.` : '',
        c.summary ? `Historical comparables (${c.base?.league} ${c.base ? seasonLabel(c.base.season) : ''}, age ${c.base?.age}, ${c.base?.ppg.toFixed(2)} P/GP): ${c.summary.n} similar seasons, ${Math.round(c.summary.reached82 * 100)}% reached 82 NHL games, ${Math.round(c.summary.reached200 * 100)}% reached 200. Closest: ${c.rows.slice(0, 5).map((x) => `${x.name} (${x.nhlGp} NHL GP)`).join(', ')}.` : c.note,
        t?.empirical ? `NHL translation from ${t.from.league}: ${t.empirical.low.toFixed(0)}–${t.empirical.high.toFixed(0)} points per 82 (mid ${t.empirical.mid.toFixed(0)}; ${t.empirical.n} past jumps; confidence ${t.confidence}).${t.nhle !== null ? ` NHLe estimate ${t.nhle.toFixed(0)}.` : ''}` : '',
        d.note,
        c.summary ? c.note : ''
      ].filter(Boolean).join('\n')
    }
  }),
  defineTool({
    name: 'hockey_discoveries',
    description: 'Hidden-gem discovery: underrated or overlooked players JARVIS found in the data (late-round/undrafted outperformers, accelerating development, teenagers producing in men’s leagues such as the KHL, SHL or Liiga, defensive value the box score misses, statistical outliers), each with evidence and the autopilot’s investigation. Also the latest regression flags (players likely to cool off or heat up).',
    schema: z.object({ kind: z.enum(['late-pick', 'accelerating', 'young-in-men', 'defensive-value', 'outlier']).optional(), league: z.string().max(20).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: () => ({ title: 'Hockey discoveries', detail: '' }),
    run: async (i, ctx) => {
      const X = ctx.hockey!.discovery
      X.scan()
      let rows = X.list({ kind: i.kind, limit: 60 }).filter((r) => r.status !== 'dismissed')
      if (i.league) rows = rows.filter((r) => JSON.stringify(r.evidence).toLowerCase().includes(i.league!.toLowerCase()) || String(r.title).toLowerCase().includes(i.league!.toLowerCase()))
      const reg = ctx.hockey!.intel.regression()
      return [
        rows.length ? rows.slice(0, 12).map((r) => `• ${r.title} — ${r.explanation} Evidence: ${(r.evidence as { label: string; value: string; source: string }[]).map((e) => `${e.label}: ${e.value} (${e.source})`).join('; ')}`).join('\n') : 'No discoveries match.',
        reg.players.length ? `Regression flags: ${reg.players.slice(0, 8).map((p) => `${p.name} (${p.flag}, likely ${p.direction}: ${p.evidence})`).join('; ')}. ${reg.method}` : ''
      ].filter(Boolean).join('\n')
    }
  }),
  defineTool({
    name: 'hockey_news',
    description: 'Hockey news from established outlets’ feeds (ESPN, Sportsnet, The Hockey News, CBS), each labelled credible reporting or rumour (as framed by the outlet), rumoured trades checked against official NHL roster changes, injury reports by player, and the daily hockey briefing (results, standings movers, transactions, watchlist alerts, discoveries, injuries, news).',
    schema: z.object({ view: z.enum(['news', 'injuries', 'briefing', 'rumours']).optional(), team: z.string().max(4).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey news', detail: i.view ?? 'news' }),
    run: async (i, ctx) => {
      const N = ctx.hockey!.news
      await N.sync().catch(() => '')
      if (i.view === 'injuries') {
        const j = N.injuries()
        return [j.players.map((p) => `${p.name}: ${p.latest.title} (${p.latest.source}, ${String(p.latest.published ?? '').slice(0, 10)})`).join('\n') || 'No injury reports matched to players.', j.note].join('\n')
      }
      if (i.view === 'briefing') {
        const b = N.briefing()
        return [`Daily hockey briefing ${b.date}:`, b.results.length ? `Results: ${b.results.slice(0, 10).map((g) => `${g.away_name ?? g.away} ${g.away_score}–${g.home_score} ${g.home_name ?? g.home} (${g.league})`).join('; ')}` : 'No results in the last day.', b.movers.length ? `Standings movers (week): ${b.movers.map((m) => `${m.team} ${m.from}→${m.to}`).join(', ')}` : '', b.transactions.length ? `Transactions (official rosters): ${b.transactions.map((t) => `${t.player_name} ${t.from_team}→${t.to_team}`).join('; ')}` : '', b.alerts.length ? `Watchlist: ${b.alerts.map((a) => a.title).join('; ')}` : '', b.discoveries.length ? `Discoveries: ${b.discoveries.map((d) => d.title).join('; ')}` : '', b.news.length ? `News: ${b.news.slice(0, 8).map((n) => `[${n.reliability}] ${n.title} (${n.source})`).join('; ')}` : '', b.note].filter(Boolean).join('\n')
      }
      const rows = N.list({ team: i.team, reliability: i.view === 'rumours' ? 'rumour' : undefined, limit: 15 })
      return rows.length ? rows.map((n) => `[${n.reliability === 'rumour' ? 'RUMOUR' : 'credible report'}, ${n.category}] ${n.title} — ${n.source}, ${String(n.published ?? '').slice(0, 10)} ${n.url}${n.verification ? ` | ${n.verification}` : ''}`).join('\n') : 'No hockey news stored yet.'
    }
  }),
  defineTool({
    name: 'hockey_game_prep',
    description: 'Game preparation for an NHL matchup (team abbreviations, e.g. TOR and MTL): the opponent’s recent form, head-to-head, special teams and 5v5 shares with league ranks, most-used lines and pairings, goalies, top scorers and the statistical edges. With staff=true the AI coaching staff (head coach, offensive, defensive and special-teams coordinators, game-prep analyst) adds recommendations that cite the facts.',
    schema: z.object({ team: z.string().regex(/^[A-Za-z]{3}$/), opponent: z.string().regex(/^[A-Za-z]{3}$/), staff: z.boolean().optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Game preparation', detail: `${i.team} vs ${i.opponent}` }),
    run: async (i, ctx) => {
      const C = ctx.hockey!.coaching
      const a = i.team.toUpperCase()
      const b = i.opponent.toUpperCase()
      if (i.staff) {
        const r = await C.coachingStaff(a, b)
        return [...r.prep.facts.map((f) => `[${f.id}] ${f.text}`), ...r.staff.map((s) => `${s.role}: ${s.recommendations.join(' | ') || '—'}${s.risks.length ? ` Risks: ${s.risks.join(' | ')}` : ''}`), r.label].join('\n')
      }
      const p = await C.gamePrep(a, b)
      return [...p.facts.map((f) => f.text), p.edges.length ? `Edges: ${p.edges.map((e) => `${e.measure} favours ${e.favours} (${e.ranks})`).join('; ')}` : 'No large statistical edges.', p.note].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_franchise',
    description: 'A hypothetical five-year franchise plan for an NHL team (abbreviation): skaters projected along the measured aging curve, the prospect pipeline translated to the NHL, own picks valued by historical outcomes, and three strategies (contend, balanced, rebuild); plus the cap sheet from user-entered contracts. Clearly hypothetical.',
    schema: z.object({ team: z.string().regex(/^[A-Za-z]{3}$/) }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Franchise plan', detail: i.team }),
    run: async (i, ctx) => {
      const F = ctx.hockey!.front
      const f = F.franchise(i.team.toUpperCase())
      const cap = F.capSheet(i.team.toUpperCase())
      return [f.label, `Projected skater points (index of current roster) by season ${f.years.join(', ')}: ${f.totals.map((t) => t.toFixed(0)).join(', ')}.`, `Top players: ${f.players.slice(0, 8).map((p) => `${p.name} (age ${p.age}, ${p.projected82.map((x) => (x === null ? '—' : x.toFixed(0))).join('→')} pts/82)`).join('; ')}`, `Pipeline: ${f.prospects.slice(0, 6).map((p) => `${p.name}${p.translation ? ` (${p.translation.low.toFixed(0)}–${p.translation.high.toFixed(0)} NHL pts/82, ${p.translation.confidence})` : ''}`).join('; ') || 'none loaded'}`, `Picks: ${f.picks.map((p) => `${p.year} 1st (likely #${p.likelySlot}${p.value?.regular !== null && p.value?.regular !== undefined ? `, ${Math.round(p.value.regular * 100)}% of such picks reached 82 NHL GP` : ''})`).join('; ')}`, ...f.strategies.map((s) => `${s.title}: ${s.detail} Relies on: ${s.relies.join(', ') || '—'}.`), `Cap: ${cap.note}`, f.method].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_debate',
    description: 'The hockey debate room: five AI analysts (statistician, scouting record, style, development, competition level) argue a hard question about a player from the same cited evidence, challenge each other, and a moderator reports the split, the strongest arguments, missing evidence and a conclusion — disagreements are preserved.',
    schema: z.object({ player: z.string().min(2).max(80), question: z.string().min(5).max(300) }),
    risk: 'confirm',
    defaultMode: 'auto',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey debate', detail: `${i.player}: ${i.question}` }),
    run: async (i, ctx) => {
      const r = resolve(ctx, i.player)
      if (!r) return `No player matching “${i.player}”.`
      const D = ctx.hockey!.debate
      const id = await D.debate(r.id, i.question)
      const d = D.get(id) as unknown as Record<string, unknown> & { report: { conclusion: string; confidence: number; for: string[]; against: string[]; missing: string[]; disagreement: string; tally: Record<string, number> } | null; status: string; error?: string }
      if (!d.report) return `The debate did not complete: ${d.error ?? d.status}.`
      const rep = d.report
      return [`Debate: ${i.question} (${r.name}) — final positions: ${rep.tally.yes} yes, ${rep.tally.no} no, ${rep.tally.uncertain} uncertain.`, `Conclusion (confidence ${Math.round(rep.confidence * 100)}%): ${rep.conclusion}`, `For: ${rep.for.join(' | ') || '—'}`, `Against: ${rep.against.join(' | ') || '—'}`, `Still disputed: ${rep.disagreement}`, `Missing evidence: ${rep.missing.join('; ') || '—'}`, 'AI-written from cited evidence.'].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_value',
    description: 'JARVIS xGAR / xWAR (value above replacement): a transparent goals-above-replacement estimate from MoneyPuck data — even-strength offence and defence (on-ice vs off-ice expected goals), power play, finishing, penalties, and goals saved above expected for goalies — for the league leaders or a named player, with each component. Not the proprietary GAR/WAR models.',
    schema: z.object({ player: z.string().max(80).optional(), position: z.enum(['F', 'D', 'G']).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Value above replacement', detail: i.player ?? i.position ?? '' }),
    run: async (i, ctx) => {
      const v = ctx.hockey!.intel.valueAboveReplacement({ position: i.position })
      if (!v.rows.length) return 'No MoneyPuck data loaded yet.'
      const line = (r: (typeof v.rows)[number], k: number) => `${k}. ${r.name} (${r.position}, ${r.team}): xGAR ${r.xgar.toFixed(1)}, xWAR ${r.xwar.toFixed(2)} — ${Object.entries(r.parts).map(([a, b]) => `${a} ${b >= 0 ? '+' : ''}${b.toFixed(1)}`).join(', ')}`
      if (i.player) {
        const p = resolve(ctx, i.player)
        const k = p ? v.rows.findIndex((r) => r.id === p.id) : -1
        return k < 0 ? `No value estimate for “${i.player}” (needs 100+ NHL minutes this season).` : [line(v.rows[k], k + 1) + ` of ${v.rows.length}`, v.method].join('\n')
      }
      return [...v.rows.slice(0, 15).map((r, k) => line(r, k + 1)), v.method].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_draft_history',
    description: 'NHL draft history and records: how often each pick slot produced 82- or 200-game NHL players (from real career totals), a draft class review (steals, early picks who did not establish themselves), and all-time NHL leaders (points, goals, assists, games, goalie wins, shutouts).',
    schema: z.object({ year: z.number().int().min(1963).max(2100).optional(), leaders: z.enum(['points', 'goals', 'assists', 'games', 'wins', 'shutouts']).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Draft history and records', detail: i.year ? String(i.year) : (i.leaders ?? '') }),
    run: async (i, ctx) => {
      const D = ctx.hockey!.draft
      if (i.leaders) {
        const l = D.leaders(i.leaders)
        return l.rows.length ? [`All-time NHL ${l.metric.label}:`, ...l.rows.slice(0, 20).map((r) => `${r.rank}. ${r.name} ${r.value} (${r.gp} GP)`), l.note].join('\n') : 'All-time leaders not loaded yet.'
      }
      if (i.year) {
        const c = D.classReview(i.year)
        return [`${i.year} draft: ${c.note}`, `Most NHL games: ${c.byGames.map((p) => `${p.name} (#${p.overall}, ${p.gp} GP)`).join('; ')}`, c.steals.length ? `Steals (after round 1): ${c.steals.map((p) => `${p.name} #${p.overall} (${p.gp} GP)`).join('; ')}` : '', c.notEstablished.length ? `Top-10 picks under 82 NHL games: ${c.notEstablished.map((p) => `${p.name} #${p.overall}`).join('; ')}` : ''].filter(Boolean).join('\n')
      }
      const h = D.history()
      return [`Draft slot outcomes (${h.classes.length} classes):`, ...h.buckets.map((b) => `${b.label}: ${b.picks} picks, ${b.regular !== null ? Math.round(b.regular * 100) : '—'}% reached 82 NHL GP, ${b.established !== null ? Math.round(b.established * 100) : '—'}% reached 200, median ${b.medianGp ?? '—'} GP`), h.note].join('\n')
    }
  }),
  defineTool({
    name: 'hockey_connections',
    description: 'Hockey relationships: a player’s teammates across leagues (from career records), the shortest teammate chain linking two players, or a club’s alumni and what they became in the NHL. Shared history is a fact, not a cause.',
    schema: z.object({ player: z.string().max(80).optional(), other: z.string().max(80).optional(), club: z.string().max(80).optional() }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Hockey connections', detail: [i.player, i.other, i.club].filter(Boolean).join(' – ') }),
    run: async (i, ctx) => {
      const R = ctx.hockey!.relations
      if (i.club) {
        const c = R.clubAlumni(i.club)
        return c.summary ? [`${i.club}: ${c.summary.n} players in the database, ${c.summary.reachedNhl} reached the NHL, ${c.summary.established} played 200+ games.`, `Most NHL games: ${(c.players as Record<string, unknown>[]).slice(0, 10).map((p) => `${p.name} (${p.nhl_gp})`).join(', ')}`, c.note].join('\n') : `No players from ${i.club} in the database.`
      }
      const a = i.player ? resolve(ctx, i.player) : null
      if (!a) return 'Name a player (or a club).'
      if (i.other) {
        const b = resolve(ctx, i.other)
        if (!b) return `No player matching “${i.other}”.`
        const p = R.path(a.id, b.id)
        return p.found ? `${a.name} → ${b.name}: ${(p.chain as { fromName: string; toName: string; via: string }[]).map((c) => `${c.fromName} and ${c.toName} were teammates at ${c.via}`).join('; ')}` : (p.note ?? 'No chain found.')
      }
      const t = R.teammates(a.id)
      return [`${a.name}: ${t.total} teammates in the database.`, t.teammates.slice(0, 15).map((x) => `${x.name} (${x.together})`).join('\n'), t.note].join('\n')
    }
  }),
  defineTool({
    name: 'open_hockey',
    description:
      'Open the Hockey Intelligence Centre (dashboard, league centre, NHL standings, teams, players, prospects and watchlists, draft, scouting and predictions, analytics, trade simulator, tactics, history, video intelligence, development, research), optionally on a player (id) or a league (id such as NHL, LIIGA, SHL, KHL, OHL).',
    schema: z.object({
      section: z.enum(['dashboard', 'leagues', 'nhl', 'teams', 'players', 'prospects', 'draft', 'scouting', 'analytics', 'goalies', 'frontoffice', 'coaching', 'trade', 'tactics', 'history', 'world', 'news', 'university', 'video', 'development', 'research']).optional(),
      player: z.number().int().optional(),
      league: z.string().max(12).optional()
    }),
    risk: 'safe',
    category: 'hockey',
    describe: (i) => ({ title: 'Open Hockey Intelligence', detail: i.section ?? '' }),
    run: async (i, ctx) => {
      ctx.emit({ type: 'navigate', target: 'view:hockey', ...(i.player ? { tab: `player:${i.player}` } : i.league ? { tab: `league:${i.league.toUpperCase()}` } : i.section ? { tab: i.section } : {}) })
      return 'Opened the Hockey Intelligence Centre.'
    }
  })
]
