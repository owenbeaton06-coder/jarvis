// HOCKEY INTELLIGENCE CENTRE as a module: the hockey.* handlers, the "hockey" research job (every 3 hours:
// standings, stats, rosters → transactions, prospects, draft rankings, MoneyPuck, news, profile refresh,
// findings), start-up and a briefing line. Updates to the public hockey database are autonomous; nothing
// here publishes, buys or contacts anyone.
import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { JobEngine } from '../jobs/engine'
import type { AppModule } from '../modules/types'
import { HockeyAssets } from './assets'
import { HockeyGlobal, type DirectoryFilter } from './global'
import { HockeyPredictions } from './predictions'
import { HockeyScouting } from './scouting'
import { HockeyService, type HockeyDeps } from './service'
import { HockeyVideo, type VideoNative } from './video'
import { HockeyWatch, subjectKey, type WatchSubject } from './watch'

export interface HockeyHost extends Omit<HockeyDeps, 'db'> {
  db: Database.Database
  jobs: JobEngine
  locked: () => boolean
  log: (m: string, e?: unknown) => void
  /** Ask a question about a watched video (the Video service); used for footage feedback. */
  askVideo?: (videoId: number, question: string) => Promise<string>
  /** Folders for cached images and uploaded hockey video. */
  assetsDir: string
  videoDir: string
  /** The native helper's hockey-video commands (null off the Mac app). */
  videoNative?: () => VideoNative | null
  /** Ask the user to choose a video file (a native open dialog). */
  pickVideo?: () => Promise<string | null>
  /** HockeyTech keys by league, stored in the Keychain-backed vault. */
  setSecret?: (name: 'hockeytech', value: string | null) => void
  modelLabel?: () => string
}

const id = z.number().int().positive()
const team = z.string().regex(/^[A-Z]{2,3}$/)

const league = z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,11}$/)
const subject = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('player'), id }),
  z.object({ kind: z.literal('league'), league, extId: z.string().max(40) }),
  z.object({ kind: z.literal('ranked'), year: z.number().int().min(2000).max(2100), name: z.string().min(2).max(120), birthDate: z.string().max(10) })
])
const priority = z.union([z.literal(1), z.literal(2), z.literal(3)])

export function createHockeyModule(h: HockeyHost) {
  let global: HockeyGlobal | null = null
  let watch: HockeyWatch | null = null
  let predictions: HockeyPredictions | null = null
  let scouting: HockeyScouting | null = null
  // Further research steps run inside each cycle (the service calls back with its step scheduler).
  const more: HockeyDeps['more'] = async (step) => {
    const g = global!
    g.mirrorNhlTeams()
    await step('schedule', 3600_000, () => g.syncSchedule())
    await step('liiga', 3 * 3600_000, () => g.syncLiiga())
    for (const l of g.registry().filter((x) => x.provider === 'hockeytech' && x.enabled && keys()[x.id])) await step(`hockeytech:${l.id}`, 6 * 3600_000, () => g.syncHockeyTech(l.id))
    await step('identity', 6 * 3600_000, () => g.syncIdentity(4))
    await step('snapshots', 3600_000, async () => `season snapshots (${watch!.snapshotSeasons()} rows)`)
    await step('watch', 0, async () => {
      const m = watch!.monitor()
      return `watchlists (${m.checked} players checked, ${m.alerts} alert(s))`
    })
    await step('predictions', 24 * 3600_000, async () => {
      const r = predictions!.resolve()
      return `predictions (${r.resolved} resolved, ${r.unverifiable} unverifiable, ${r.waiting} awaiting data)`
    })
    await step('scouting', 12 * 3600_000, () => scouting!.autoScout(1))
  }
  const keys = (): Record<string, string> => {
    try {
      return JSON.parse(h.secret?.('hockeytech') ?? '{}') as Record<string, string>
    } catch {
      return {}
    }
  }
  const hk = new HockeyService({ ...h, more })
  global = new HockeyGlobal({ db: h.db, http: hk.http, base: hk, keys, setKeys: h.setSecret ? (k) => h.setSecret!('hockeytech', Object.keys(k).length ? JSON.stringify(k) : null) : undefined })
  watch = new HockeyWatch({ db: h.db, base: hk, global })
  predictions = new HockeyPredictions({ db: h.db, base: hk, global })
  scouting = new HockeyScouting({ db: h.db, base: hk, global, predictions, complete: h.complete, aiReady: h.aiReady, modelLabel: h.modelLabel, changed: h.changed })
  const video = new HockeyVideo({ db: h.db, dir: h.videoDir, native: () => h.videoNative?.() ?? null, changed: h.changed, log: h.log })
  const assets = new HockeyAssets({
    db: h.db,
    dir: h.assetsDir,
    locked: h.locked,
    log: h.log,
    testHost: process.env.JARVIS_USER_DATA ? process.env.JARVIS_ASSET_TEST_HOST : undefined,
    licence: (u) => global!.wikidata.commonsLicence(u),
    videoFile: (vid) => video.file(vid),
    videoFrame: (vid, n) => video.frame(vid, n)
  })
  try {
    global.seed()
    global.mirrorNhlTeams()
  } catch (e) {
    h.log('hockey league registry seed failed', e)
  }
  const G = global
  const W = watch
  const P = predictions
  const S = scouting
  const handlers = () => ({
    'hockey.dashboard': () => ({
      ...hk.dashboard(),
      games: G.games(),
      trending: W.trending(),
      trendingProspects: W.trendingProspects(),
      alerts: W.alerts(8),
      news: hk.news(6),
      scoutRuns: S.runs(undefined, 5),
      leagues: G.leagues().map((l) => ({ id: l.id, short: l.short, name: l.name, region: l.region, logo: l.logo, country: l.country, connected: l.connected, coverage: l.coverage })),
      predictions: P.performance().overall
    }),
    'hockey.search': (q: string) => hk.search(z.string().min(1).max(80).parse(q)),
    'hockey.player': (pid: number, refresh?: boolean) => hk.player(id.parse(pid), { refresh: !!refresh }),
    'hockey.team': (t: string) => hk.team(team.parse(t)),
    'hockey.standings': () => hk.standings(),
    'hockey.teamCompare': (a: string, b: string) => hk.teamCompare(team.parse(a), team.parse(b)),
    'hockey.prospects': (o?: unknown) =>
      hk.prospects(
        z
          .object({
            position: z.enum(['F', 'C', 'L', 'R', 'D', 'G']).optional(),
            shoots: z.enum(['L', 'R']).optional(),
            league: z.string().max(40).optional(),
            team: team.optional(),
            flag: z.enum(['sleeper', 'breakout', 'underrated', 'overrated']).optional(),
            limit: z.number().int().min(1).max(500).optional()
          })
          .parse(o ?? {})
      ),
    'hockey.draft': (year?: number) => hk.draft(year === undefined ? undefined : z.number().int().min(1963).max(2100).parse(year)),
    'hockey.draftClass': (year: number) => hk.draftClass(z.number().int().min(1963).max(2100).parse(year)),
    'hockey.compare': (ids: number[], eraAdjust?: boolean) => hk.compare(z.array(id).min(2).max(4).parse(ids), { eraAdjust: !!eraAdjust }),
    'hockey.trade': (a: unknown, b: unknown, narrative?: boolean) => {
      const side = z.object({ team: team, players: z.array(z.object({ id, capHit: z.number().min(0).max(30).nullable().optional(), years: z.number().int().min(0).max(8).nullable().optional() })).max(6), picks: z.array(z.object({ year: z.number().int().min(2000).max(2100), round: z.number().int().min(1).max(7), expectedOverall: z.number().int().min(1).max(224).nullable().optional() })).max(8) })
      const conv = (s: z.infer<typeof side>) => ({ team: s.team, playerIds: s.players.map((p) => p.id), players: s.players.map((p) => ({ id: p.id, name: '', position: '', age: null, gp: 0, pts: 0, toiSec: 0, xgfPct: null, savePct: null, capHit: p.capHit ?? null, years: p.years ?? null })), picks: s.picks.map((p) => ({ year: p.year, round: p.round, expectedOverall: p.expectedOverall ?? null })) })
      return hk.trade(conv(side.parse(a)), conv(side.parse(b)), { narrative: !!narrative })
    },
    'hockey.analytics': (metric: string, o?: unknown) => hk.analytics(z.enum(['xgfPct', 'cfPct', 'ffPct', 'pdo', 'p60', 'ixG', 'hdcfPct']).parse(metric), z.object({ minToiMin: z.number().min(0).max(3000).optional(), position: z.enum(['F', 'D']).optional(), limit: z.number().int().min(1).max(200).optional() }).parse(o ?? {})),
    'hockey.history': (q: string) => hk.history(z.string().min(2).max(200).parse(q)),
    'hockey.tactics': () => hk.tactics(),
    'hockey.research': () => hk.researchStatus(),
    'hockey.cycle': () => hk.cycle({ force: true }),
    'hockey.follow': (kind: 'player' | 'team', ref: string, on: boolean) => hk.follow(z.enum(['player', 'team']).parse(kind), z.string().max(20).parse(ref), !!on),
    'hockey.addNote': (o: unknown) => hk.addNote(z.object({ playerId: id.nullable().optional(), team: team.nullable().optional(), kind: z.enum(['external', 'statistical']), title: z.string().min(2).max(200), body: z.string().min(2).max(4000), source: z.string().min(2).max(200), url: z.string().url().nullable().optional(), publishedAt: z.string().max(40).nullable().optional() }).parse(o)),
    'hockey.addContract': (o: unknown) => hk.addContract(z.object({ playerId: id, capHit: z.number().min(0).max(30), years: z.number().int().min(0).max(8), expires: z.number().int().min(2000).max(2100).nullable().optional(), status: z.string().max(40).nullable().optional(), source: z.string().min(2).max(200), url: z.string().url().nullable().optional() }).parse(o)),
    'hockey.scoutingSummary': (pid: number) => hk.scoutingSummary(id.parse(pid)),
    'hockey.me': () => hk.me(),
    'hockey.saveMe': (p: unknown) => hk.saveMe(z.object({ team: z.string().max(80), league: z.string().max(80), position: z.string().max(20), shoots: z.string().max(5), style: z.string().max(300), equipment: z.string().max(600), about: z.string().max(1000) }).parse(p)),
    'hockey.addGame': (g: unknown) => hk.addGame(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), opponent: z.string().max(80).optional(), result: z.string().max(20).nullable().optional(), goals: z.number().int().min(0).max(20).nullable().optional(), assists: z.number().int().min(0).max(20).nullable().optional(), shots: z.number().int().min(0).max(60).nullable().optional(), plusMinus: z.number().int().min(-15).max(15).nullable().optional(), toiMin: z.number().min(0).max(80).nullable().optional(), saves: z.number().int().min(0).max(100).nullable().optional(), shotsAgainst: z.number().int().min(0).max(100).nullable().optional(), notes: z.string().max(2000).optional(), selfRating: z.number().int().min(1).max(10).nullable().optional() }).parse(g)),
    'hockey.deleteGame': (gid: number) => hk.deleteGame(id.parse(gid)),
    'hockey.addGoal': (skill: string, goal: string, target?: string) => hk.addGoal(z.string().min(2).max(60).parse(skill), z.string().min(3).max(300).parse(goal), target ? z.string().max(100).parse(target) : null),
    'hockey.setGoal': (gid: number, status: string) => hk.setGoal(id.parse(gid), z.enum(['active', 'done', 'dropped']).parse(status)),
    'hockey.addLog': (kind: string, text: string, goalId?: number, rating?: number) =>
      hk.addLog(z.enum(['training', 'note', 'equipment']).parse(kind), z.string().min(2).max(2000).parse(text), goalId ? id.parse(goalId) : null, rating ? z.number().int().min(1).max(10).parse(rating) : null),
    // ---- 2.0: leagues, directory, profiles, watchlists, scouting, predictions, video, assets
    'hockey.leagues': () => G.leagues(),
    'hockey.league': (lid: string) => G.league(league.parse(lid)),
    'hockey.leagueTeam': (lid: string, key: string) => G.leagueTeam(league.parse(lid), z.string().min(1).max(40).parse(key)),
    'hockey.leaguePlayer': (lid: string, ext: string) => G.leaguePlayer(league.parse(lid), z.string().min(1).max(40).parse(ext)),
    'hockey.addLeague': (o: unknown) =>
      G.addLeague(
        z
          .object({
            id: league,
            name: z.string().min(2).max(80),
            short: z.string().max(30).optional(),
            region: z.enum(['north-america', 'eurasia', 'europe', 'international']),
            country: z
              .string()
              .regex(/^[A-Z]{2}(,[A-Z]{2})*$/)
              .nullable()
              .optional(),
            level: z.enum(['pro', 'junior', 'college', 'international']),
            tier: z.number().int().min(1).max(9).nullable().optional(),
            aliases: z.array(z.string().min(1).max(40)).max(12).optional(),
            nhle: z.number().min(0).max(1).nullable().optional(),
            provider: z.enum(['hockeytech', 'none']).optional(),
            clientCode: z
              .string()
              .regex(/^[a-z0-9_-]{2,20}$/)
              .optional()
          })
          .parse(o)
      ),
    'hockey.updateLeague': (lid: string, p: unknown) =>
      G.updateLeague(
        league.parse(lid),
        z
          .object({
            aliases: z.array(z.string().min(1).max(40)).max(12).optional(),
            nhle: z.number().min(0).max(1).nullable().optional(),
            enabled: z.boolean().optional(),
            provider: z.enum(['nhl', 'liiga', 'hockeytech', 'none']).optional(),
            clientCode: z
              .string()
              .regex(/^[a-z0-9_-]{2,20}$/)
              .optional()
          })
          .parse(p ?? {})
      ),
    'hockey.setLeagueKey': (lid: string, key: string) =>
      G.setLeagueKey(
        league.parse(lid),
        z
          .string()
          .max(120)
          .regex(/^[\w-]*$/)
          .parse(key)
      ),
    'hockey.syncLeague': async (lid: string) => {
      const l = G.leagueRow(league.parse(lid))
      const r = l.provider === 'liiga' ? await G.syncLiiga() : l.provider === 'hockeytech' ? await G.syncHockeyTech(l.id) : l.provider === 'nhl' ? await G.syncSchedule() : 'No data feed for this league.'
      h.changed?.()
      return r
    },
    'hockey.directory': (f?: unknown) =>
      G.directory(
        z
          .object({
            q: z.string().max(80).optional(),
            league: league.optional(),
            team: z.string().max(40).optional(),
            position: z.enum(['F', 'C', 'L', 'R', 'D', 'G']).optional(),
            nationality: z
              .string()
              .regex(/^[A-Za-z]{2,3}$/)
              .optional(),
            ageMin: z.number().int().min(10).max(60).optional(),
            ageMax: z.number().int().min(10).max(60).optional(),
            draftEligible: z.number().int().min(2000).max(2100).optional(),
            minGp: z.number().int().min(0).max(100).optional(),
            minPts: z.number().int().min(0).max(300).optional(),
            minPpg: z.number().min(0).max(5).optional(),
            status: z.enum(['active', 'prospect', 'historical']).optional(),
            sort: z.enum(['pts', 'ppg', 'g', 'age', 'name', 'adjusted']).optional(),
            limit: z.number().int().min(1).max(500).optional(),
            offset: z.number().int().min(0).max(100000).optional()
          })
          .parse(f ?? {}) as DirectoryFilter
      ),
    'hockey.nationalities': () => G.nationalities(),
    'hockey.profile': async (pid: number, refresh?: boolean) => {
      const v = await hk.player(id.parse(pid), { refresh: !!refresh })
      return {
        ...v,
        extras: G.profileExtras(Number(v.player.id)),
        scouting: S.runs(Number(v.player.id), 5),
        predictions: P.list({ playerId: Number(v.player.id) }),
        watched: W.watchedIn(subjectKey({ kind: 'player', id: Number(v.player.id) })),
        watchHistory: W.history(subjectKey({ kind: 'player', id: Number(v.player.id) }))
      }
    },
    'hockey.searchAll': (q: string) => G.searchAll(z.string().min(1).max(80).parse(q)),
    'hockey.games': () => G.games(),
    'hockey.watchlists': () => W.lists(),
    'hockey.createWatchlist': (name: string, description?: string) => W.createList(z.string().min(1).max(60).parse(name), z.string().max(300).optional().parse(description) ?? ''),
    'hockey.renameWatchlist': (lid: number, name: string, description?: string) =>
      W.renameList(id.parse(lid), z.string().min(1).max(60).parse(name), description === undefined ? undefined : z.string().max(300).parse(description)),
    'hockey.deleteWatchlist': (lid: number) => W.deleteList(id.parse(lid)),
    'hockey.watch': (s: unknown, o?: unknown) => {
      const r = W.add(subject.parse(s) as WatchSubject, z.object({ listId: id.optional(), priority: priority.optional(), notes: z.string().max(2000).optional() }).parse(o ?? {}))
      h.changed?.()
      return r
    },
    'hockey.updateWatch': (itemId: number, p: unknown) => {
      W.update(id.parse(itemId), z.object({ priority: priority.optional(), notes: z.string().max(2000).optional(), listId: id.optional() }).parse(p ?? {}))
      h.changed?.()
    },
    'hockey.unwatch': (itemId: number) => {
      W.remove(id.parse(itemId))
      h.changed?.()
    },
    'hockey.watchHistory': (key: string) => W.history(z.string().max(200).parse(key)),
    'hockey.alerts': () => W.alerts(100),
    'hockey.monitor': () => {
      const r = W.monitor()
      h.changed?.()
      return r
    },
    'hockey.scout': (pid: number) => S.start(id.parse(pid)),
    'hockey.scoutRuns': (pid?: number) => S.runs(pid === undefined || pid === null ? undefined : id.parse(pid), 50),
    'hockey.scoutRun': (rid: number) => S.run_(id.parse(rid)),
    'hockey.predictions': (o?: unknown) =>
      P.list(z.object({ playerId: id.optional(), by: z.string().max(40).optional(), status: z.enum(['open', 'resolved']).optional(), limit: z.number().int().min(1).max(1000).optional() }).parse(o ?? {})),
    'hockey.predictionPerformance': () => P.performance(),
    'hockey.resolvePredictions': () => {
      const r = P.resolve()
      h.changed?.()
      return r
    },
    'hockey.videos': () => video.list(),
    'hockey.video': (vid: number) => video.detail(id.parse(vid)),
    'hockey.uploadVideo': async (o?: unknown) => {
      const meta = z.object({ title: z.string().max(160).optional(), subject: z.string().max(40).optional(), notes: z.string().max(2000).optional() }).parse(o ?? {})
      if (!h.pickVideo) throw new Error('Uploading video needs the JARVIS Mac app.')
      const path = await h.pickVideo()
      return path ? video.upload(path, meta) : null
    },
    'hockey.updateVideo': (vid: number, p: unknown) =>
      video.update(id.parse(vid), z.object({ title: z.string().min(1).max(160).optional(), subject: z.string().max(40).optional(), notes: z.string().max(2000).optional() }).parse(p ?? {})),
    'hockey.reprocessVideo': (vid: number) => video.reprocess(id.parse(vid)),
    'hockey.deleteVideo': (vid: number) => video.delete(id.parse(vid)),
    'hockey.claimTrack': (vid: number, track: number) => video.claimTrack(id.parse(vid), id.parse(track)),
    'hockey.assetCredits': (urls: string[]) =>
      assets.credits(
        z
          .array(z.string().max(600))
          .max(200)
          .parse(urls ?? [])
      ),
    'hockey.analyzeFootage': async (videoId: number, focus?: string) => {
      if (!h.askVideo) throw new Error('Footage analysis needs the Video service (JARVIS Mac app).')
      if (!h.aiReady?.()) throw new Error('Footage analysis needs an AI provider.')
      const vid = id.parse(videoId)
      const answer = await h.askVideo(vid, `You are a hockey development coach reviewing the user's own footage${focus ? ` with a focus on ${String(focus).slice(0, 200)}` : ''}. Reply in three labelled sections:\nOBSERVED: only actions that are visible in the frames or stated in the transcript, each with its timestamp.\nJUDGMENTS: your coaching opinions about technique and decisions, clearly as opinions.\nDRILLS: 2–4 specific drills for what you saw.\nIf the video does not clearly show hockey play, say so and leave the sections empty.`)
      const sec = (label: string) => (new RegExp(`${label}:([\\s\\S]*?)(?=\\n(?:OBSERVED|JUDGMENTS|DRILLS):|$)`, 'i').exec(answer)?.[1] ?? '').split('\n').map((x) => x.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean)
      const rid = hk.saveReport({ videoId: vid, title: `Footage review${focus ? `: ${String(focus).slice(0, 60)}` : ''}`, observed: sec('OBSERVED'), judgments: sec('JUDGMENTS'), drills: sec('DRILLS'), by: 'AI-written from the video’s frames and transcript' })
      return { id: rid, raw: answer }
    }
  })

  const module: AppModule & {
    handlers: typeof handlers
    hockey: HockeyService
    global: HockeyGlobal
    watch: HockeyWatch
    scouting: HockeyScouting
    predictions: HockeyPredictions
    video: HockeyVideo
    assets: HockeyAssets
  } = {
    id: 'hockey',
    handlers,
    hockey: hk,
    global: G,
    watch: W,
    scouting: S,
    predictions: P,
    video,
    assets,
    runners: {
      hockey: async () => {
        if (h.locked()) return { result: 'Signed out; hockey research waits.', verified: true }
        // Throwaway test profiles never reach the real NHL/MoneyPuck on their own; tests point the sources at fixtures.
        if (process.env.JARVIS_USER_DATA && !process.env.JARVIS_NHL_WEB_URL) return { result: 'Test profile without hockey fixtures: automatic research skipped.', verified: true }
        return { result: await hk.cycle(), verified: null }
      }
    },
    briefing: () => {
      try {
        const f = hk
          .findings(30)
          .filter((x) => Number(x.importance) >= 2 && !x.read)
          .slice(0, 3)
        return f.map((x) => ({ level: 'info' as const, text: `Hockey: ${String(x.title)}` }))
      } catch {
        return []
      }
    },
    afterStart: () => {
      try {
        video.resume()
      } catch (e) {
        h.log('hockey video resume failed', e)
      }
      try {
        h.jobs.ensure(
          'hockey:research',
          {
            kind: 'hockey',
            title: 'Hockey Intelligence: research and updates',
            objective: 'Standings, stats, rosters, prospects, draft rankings, advanced stats and news; detect developments',
            recur: 'every:3h',
            priority: 4,
            target: 'mac'
          },
          true
        )
      } catch (e) {
        h.log('hockey start-up failed', e)
      }
    }
  }
  return module
}
export type HockeyModule = ReturnType<typeof createHockeyModule>
