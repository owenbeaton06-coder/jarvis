// MULTI-AGENT DEBATE ROOM — specialists argue a hard question about a player from the same numbered
// evidence (statistics, scouting record, playing style, development and comparables, competition level),
// then read each other's positions and may revise, and a moderator writes a report that keeps the
// disagreements and names the missing evidence instead of forcing consensus. Every claim must cite
// evidence; uncited claims are removed. Sessions are stored.
import type Database from 'better-sqlite3'
import type { HockeyIntel } from './intel'
import { citedOnly, jsonOf, type HockeyScouting } from './scouting'
import type { HockeyService } from './service'

type Row = Record<string, unknown>
const J = <T>(v: unknown, d: T): T => {
  try {
    return typeof v === 'string' ? (JSON.parse(v) as T) : d
  } catch {
    return d
  }
}

export const DEBATERS = [
  { id: 'stats', name: 'Statistician', lens: 'production, rates and league-adjusted numbers' },
  { id: 'scouting', name: 'Scouting record', lens: 'what scouts and the user have actually documented about him, and what nobody has' },
  { id: 'style', name: 'Style analyst', lens: 'his playing-style fingerprint and the players he resembles' },
  { id: 'development', name: 'Development analyst', lens: 'age, trajectory and what historically similar players became' },
  { id: 'competition', name: 'Competition analyst', lens: 'the level of his league and how production there translates' }
] as const
export const QUESTIONS = ['Is he genuinely underrated?', 'Is he overrated?', 'Is he a likely breakout candidate?', 'Is he ready for the NHL?', 'Will he become an established NHL player?']

export class HockeyDebate {
  private running = new Set<number>()
  constructor(
    private d: {
      db: Database.Database
      base: HockeyService
      intel: HockeyIntel
      scouting: HockeyScouting
      complete?: (p: { system: string; prompt: string; maxTokens?: number }) => Promise<string>
      aiReady?: () => boolean
      modelLabel?: () => string
      changed?: () => void
    }
  ) {}
  private get db() {
    return this.d.db
  }

  /** The shared evidence: the scouting evidence plus style, comparables and translation summaries. */
  evidence(playerId: number) {
    const items = this.d.scouting.evidence(playerId).items.map((i) => ({ id: i.id, text: i.text, source: i.source }))
    const add = (text: string, source: string) => items.push({ id: `E${items.length + 1}`, text, source })
    const dna = this.d.intel.dna(playerId)
    if (dna.traits)
      add(
        `Playing-style fingerprint (percentiles vs NHL ${dna.position === 'D' ? 'defencemen' : 'forwards'}): ${dna.traits.map((t) => `${t.label} ${t.pct}`).join(', ')}. Most similar this season: ${dna.similar
          .slice(0, 3)
          .map((s) => s.name)
          .join(', ')}.`,
        'JARVIS Player DNA (MoneyPuck)'
      )
    else if (dna.basic) add(`Box-score fingerprint in ${dna.basic.league}: ${dna.basic.traits.map((t) => `${t.label} ${t.pct}th percentile`).join(', ')} (n=${dna.basic.peers}).`, 'JARVIS Player DNA (box score)')
    const c = this.d.intel.comparables(playerId)
    if (c.summary)
      add(
        `${c.summary.n} historically comparable seasons (same league, age, rate): ${Math.round(c.summary.reached82 * 100)}% reached 82 NHL games, ${Math.round(c.summary.reached200 * 100)}% reached 200. Closest: ${c.rows
          .slice(0, 3)
          .map((r) => `${r.name} (${r.nhlGp} NHL GP)`)
          .join(', ')}. Biased upward (database of NHL-connected players).`,
        'JARVIS comparables'
      )
    const t = this.d.intel.translate(playerId)
    if (t?.empirical)
      add(
        `League translation from ${t.from.league}: ${t.empirical.low.toFixed(0)}–${t.empirical.high.toFixed(0)} NHL points per 82 (middle half of ${t.empirical.n} jumps; confidence ${t.confidence}).${t.nhle !== null ? ` NHLe factor estimate ${t.nhle.toFixed(0)}.` : ''}`,
        'JARVIS translation engine'
      )
    return items
  }

  start(playerId: number, question: string): number {
    if (!this.d.complete || !this.d.aiReady?.()) throw new Error('The debate room needs an AI provider.')
    this.evidence(playerId)
    const id = Number(
      this.db.prepare("INSERT INTO hk_debates (player_id, question, at, status, model) VALUES (?, ?, ?, 'running', ?)").run(playerId, question.slice(0, 300), this.d.base.iso(), this.d.modelLabel?.() ?? 'AI')
        .lastInsertRowid
    )
    this.running.add(id)
    void this.run(id, playerId, question)
      .catch((e) => this.db.prepare("UPDATE hk_debates SET status = 'failed', error = ? WHERE id = ?").run(e instanceof Error ? e.message.slice(0, 300) : String(e), id))
      .finally(() => (this.running.delete(id), this.d.changed?.()))
    this.d.changed?.()
    return id
  }
  async debate(playerId: number, question: string): Promise<number> {
    const id = this.start(playerId, question)
    while (this.running.has(id)) await new Promise((r) => setTimeout(r, 20))
    return id
  }

  private async run(id: number, playerId: number, question: string) {
    const name = String((this.db.prepare('SELECT full_name FROM hk_players WHERE id = ?').get(playerId) as { full_name: string }).full_name)
    const ev = this.evidence(playerId)
    const ids = new Set(ev.map((e) => e.id))
    const evText = ev.map((e) => `[${e.id}] ${e.text} (${e.source})`).join('\n')
    const rounds: { round: number; agent: string; position: string; arguments: string[]; missing: string; changed?: boolean; removed: number }[] = []
    const ask = async (system: string, prompt: string) => jsonOf(await this.d.complete!({ system, prompt, maxTokens: 700 })) ?? {}
    // Round 1: independent positions.
    for (const a of DEBATERS) {
      const j = await ask(
        `You are the ${a.name} in a hockey debate about ${name}. Your lens: ${a.lens}. Question: "${question}". Use ONLY the numbered evidence and cite it like [E2] in every argument; say plainly when the evidence is missing. Nobody has watched him unless the evidence says so. Reply with ONLY JSON: {"position": "yes" | "no" | "uncertain", "arguments": ["... [E#]"], "missing": "evidence that would settle it"}`,
        evText
      )
      const c = citedOnly(j.arguments, ids)
      rounds.push({
        round: 1,
        agent: a.name,
        position: ['yes', 'no', 'uncertain'].includes(String(j.position)) ? String(j.position) : 'uncertain',
        arguments: c.kept,
        missing: String(j.missing ?? '').slice(0, 300),
        removed: c.dropped
      })
    }
    // Round 2: challenge and reconsider.
    const r1 = rounds.map((r) => `${r.agent}: ${r.position.toUpperCase()} — ${r.arguments.join(' | ') || 'no cited argument'} (missing: ${r.missing})`).join('\n')
    for (const a of DEBATERS) {
      const mine = rounds.find((r) => r.agent === a.name)!
      const j = await ask(
        `You are the ${a.name}. You said: ${mine.position}. Read the other positions, challenge the weakest argument you disagree with, and keep or change your position on the evidence alone (citing [E#]). Reply with ONLY JSON: {"position": "yes" | "no" | "uncertain", "arguments": ["... [E#]"], "missing": "...", "changed": true | false}`,
        `${evText}\n\nRound 1:\n${r1}`
      )
      const c = citedOnly(j.arguments, ids)
      rounds.push({
        round: 2,
        agent: a.name,
        position: ['yes', 'no', 'uncertain'].includes(String(j.position)) ? String(j.position) : mine.position,
        arguments: c.kept,
        missing: String(j.missing ?? '').slice(0, 300),
        changed: !!j.changed,
        removed: c.dropped
      })
    }
    // Moderator: a report that keeps the disagreement.
    const r2 = rounds.filter((r) => r.round === 2)
    const j = await ask(
      `You are the moderator. Write the consolidated report on "${question}" for ${name}. Do not force consensus: report the split, the strongest argument on each side (citing [E#]), what evidence is missing, and a conclusion with an honest confidence. Reply with ONLY JSON: {"conclusion": "...", "confidence": 0.05-0.95, "for": ["... [E#]"], "against": ["... [E#]"], "missing": ["..."], "disagreement": "where and why the analysts still disagree"}`,
      `${evText}\n\nFinal positions:\n${r2.map((r) => `${r.agent}: ${r.position.toUpperCase()} — ${r.arguments.join(' | ')}`).join('\n')}`
    )
    const pro = citedOnly(j.for, ids)
    const con = citedOnly(j.against, ids)
    const tally = { yes: r2.filter((r) => r.position === 'yes').length, no: r2.filter((r) => r.position === 'no').length, uncertain: r2.filter((r) => r.position === 'uncertain').length }
    const report = {
      conclusion: String(j.conclusion ?? '').slice(0, 1200),
      confidence: Math.min(0.95, Math.max(0.05, Number(j.confidence) || 0.3)),
      for: pro.kept,
      against: con.kept,
      missing: Array.isArray(j.missing) ? j.missing.map(String).slice(0, 6) : [],
      disagreement: String(j.disagreement ?? '').slice(0, 800),
      tally,
      evidence: ev
    }
    this.db.prepare("UPDATE hk_debates SET status = 'done', rounds = ?, report = ? WHERE id = ?").run(JSON.stringify(rounds), JSON.stringify(report), id)
  }

  list(playerId?: number) {
    return this.db
      .prepare(
        `SELECT d.id, d.player_id, d.question, d.at, d.status, d.error, p.full_name AS name FROM hk_debates d JOIN hk_players p ON p.id = d.player_id ${playerId ? 'WHERE d.player_id = ?' : ''} ORDER BY d.id DESC LIMIT 50`
      )
      .all(...(playerId ? [playerId] : [])) as Row[]
  }
  get(id: number) {
    const r = this.db.prepare('SELECT d.*, p.full_name AS name FROM hk_debates d JOIN hk_players p ON p.id = d.player_id WHERE d.id = ?').get(id) as Row | undefined
    if (!r) throw new Error('No such debate.')
    return { ...r, rounds: J(r.rounds, []), report: J(r.report, null), label: 'AI-written from the numbered evidence; uncited arguments were removed.' } as Row
  }
}
