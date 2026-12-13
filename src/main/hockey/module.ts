// HOCKEY INTELLIGENCE CENTRE as a module: the hockey.* handlers, the "hockey" research job (every 3 hours:
// standings, stats, rosters → transactions, prospects, draft rankings, MoneyPuck, news, profile refresh,
// findings), start-up and a briefing line. Updates to the public hockey database are autonomous; nothing
// here publishes, buys or contacts anyone.
import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { JobEngine } from '../jobs/engine'
import type { AppModule } from '../modules/types'
import { HockeyService, type HockeyDeps } from './service'

export interface HockeyHost extends Omit<HockeyDeps, 'db'> {
  db: Database.Database
  jobs: JobEngine
  locked: () => boolean
  log: (m: string, e?: unknown) => void
  /** Ask a question about a watched video (the Video service); used for footage feedback. */
  askVideo?: (videoId: number, question: string) => Promise<string>
}

const id = z.number().int().positive()
const team = z.string().regex(/^[A-Z]{2,3}$/)

export function createHockeyModule(h: HockeyHost) {
  const hk = new HockeyService(h)
  const handlers = () => ({
    'hockey.dashboard': () => hk.dashboard(),
    'hockey.search': (q: string) => hk.search(z.string().min(1).max(80).parse(q)),
    'hockey.player': (pid: number, refresh?: boolean) => hk.player(id.parse(pid), { refresh: !!refresh }),
    'hockey.team': (t: string) => hk.team(team.parse(t)),
    'hockey.standings': () => hk.standings(),
    'hockey.prospects': (o?: unknown) => hk.prospects(z.object({ position: z.enum(['F', 'C', 'L', 'R', 'D', 'G']).optional(), shoots: z.enum(['L', 'R']).optional(), league: z.string().max(40).optional(), team: team.optional(), flag: z.enum(['sleeper', 'breakout', 'underrated', 'overrated']).optional(), limit: z.number().int().min(1).max(500).optional() }).parse(o ?? {})),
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
    'hockey.addLog': (kind: string, text: string, goalId?: number, rating?: number) => hk.addLog(z.enum(['training', 'note', 'equipment']).parse(kind), z.string().min(2).max(2000).parse(text), goalId ? id.parse(goalId) : null, rating ? z.number().int().min(1).max(10).parse(rating) : null),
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

  const module: AppModule & { handlers: typeof handlers; hockey: HockeyService } = {
    id: 'hockey',
    handlers,
    hockey: hk,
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
        const f = hk.findings(20).filter((x) => Number(x.importance) >= 2 && !x.read).slice(0, 2)
        return f.map((x) => ({ level: 'info' as const, text: `Hockey: ${String(x.title)}` }))
      } catch {
        return []
      }
    },
    afterStart: () => {
      try {
        h.jobs.ensure('hockey:research', { kind: 'hockey', title: 'Hockey Intelligence: research and updates', objective: 'Standings, stats, rosters, prospects, draft rankings, advanced stats and news; detect developments', recur: 'every:3h', priority: 4, target: 'mac' }, true)
      } catch (e) {
        h.log('hockey start-up failed', e)
      }
    }
  }
  return module
}
export type HockeyModule = ReturnType<typeof createHockeyModule>
