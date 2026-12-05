// Personality service: remembers JARVIS's recent openings (so it doesn't repeat itself) and how
// the user reacted to its tone, and builds the per-turn tone note from local signals. No model calls.
import type { PersonalitySettings } from '@shared/personality'
import { line, openingOf, reactionOf, turnNote } from '@shared/personality'
import type { Repos } from '../db'
import { now } from '../db/client'

type Kind = 'opening' | 'reaction' | 'line'

export class PersonalityService {
  constructor(
    private d: {
      repos: Repos
      settings: () => PersonalitySettings
      system: () => { cpu: number | null; apps: number | null } | null
    }
  ) {}

  private add(kind: Kind, text: string): void {
    const db = this.d.repos.db.$raw
    db.prepare('INSERT INTO personality_log (at, kind, text) VALUES (?, ?, ?)').run(now(), kind, text.slice(0, 200))
    // Keep the log small: the last 40 of each kind.
    db.prepare('DELETE FROM personality_log WHERE kind = ? AND id NOT IN (SELECT id FROM personality_log WHERE kind = ? ORDER BY id DESC LIMIT 40)').run(kind, kind)
  }

  private recent(kind: Kind, n: number): string[] {
    return (this.d.repos.db.$raw.prepare('SELECT text FROM personality_log WHERE kind = ? ORDER BY id DESC LIMIT ?').all(kind, n) as { text: string }[]).map((r) => r.text).reverse()
  }

  /** Called with each user message: learn from reactions to JARVIS's tone. */
  observeUser(text: string): void {
    const r = reactionOf(text)
    if (r) this.add('reaction', r === 'liked' ? '+1' : '-1')
  }

  /** Called with each finished reply: remember how it opened. */
  observeReply(text: string): void {
    const o = openingOf(text)
    if (o.split(/\s+/).length >= 3) this.add('opening', o)
  }

  /** Sum of the last 10 reactions (+ liked, − disliked). */
  reception(): number {
    return this.recent('reaction', 10).reduce((t, x) => t + Number(x), 0)
  }

  note(t: { text: string; groups: ReadonlySet<string>; voice: boolean; conversationId: number; beforeId: number }): string | null {
    const previousUser = this.d.repos.conversations
      .messages(t.conversationId)
      .filter((m) => m.role === 'user' && m.id < t.beforeId && m.text)
      .slice(-6)
      .map((m) => m.text)
    return turnNote(this.d.settings(), { text: t.text, groups: t.groups, voice: t.voice, previousUser, recentOpenings: this.recent('opening', 6), reception: this.reception(), system: this.d.system() })
  }

  /** A notification line in JARVIS's voice (varied; plain for problems or in professional mode). */
  line(kind: Parameters<typeof line>[1], vars: Record<string, string>): string {
    const out = line(this.d.settings(), kind, vars, this.recent('line', 6))
    this.add('line', out)
    return out
  }
}
