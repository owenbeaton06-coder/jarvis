// The intelligence bus: checks every message against the policy, writes it down, then hands it over.
// A message is delivered once (its key is unique), and a refusal is recorded instead of disappearing.
import type Database from 'better-sqlite3'
import { mayPass, policyRows, PER_HOUR, SYSTEMS, type BusMessage, type Privacy, type System, type Topic } from '@shared/centre/bus'
import type { CentreDiagnostics } from '@shared/centre/views'

export interface Outgoing { topic: Topic; sender: System; subject: string; body?: string; privacy?: Privacy; ref?: string; key: string }
export class Bus {
  private on = new Map<Topic, (m: BusMessage) => string | Promise<string>>()
  constructor(private db: Database.Database, private now: () => Date, private changed: () => void, private log: (m: string, e?: unknown) => void) {}
  handle(t: Topic, f: (m: BusMessage) => string | Promise<string>): void { this.on.set(t, f) }
  /** Null: this exact message was already sent. */
  async send(o: Outgoing): Promise<BusMessage | null> {
    if (this.db.prepare('SELECT 1 FROM ic_bus WHERE key = ?').get(o.key)) return null
    const at = this.now().toISOString(), privacy = o.privacy ?? 'normal'
    const n = (this.db.prepare("SELECT count(*) AS n FROM ic_bus WHERE topic = ? AND sender = ? AND status <> 'refused' AND at >= ?").get(o.topic, o.sender, new Date(+this.now() - 3600_000).toISOString()) as { n: number }).n
    const p = mayPass({ topic: o.topic, sender: o.sender, privacy }, n)
    const put = (key: string, to: string, status: string, note: string) => this.db.prepare('INSERT OR IGNORE INTO ic_bus (key, at, topic, sender, recipient, subject, body, privacy, ref, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(key, at, o.topic, o.sender, to, o.subject.slice(0, 300), privacy === 'normal' ? (o.body ?? '').slice(0, 2000) : '', privacy, o.ref ?? '', status, note.slice(0, 400))
    if (!p.ok) {
      // A flood is one line per hour, not hundreds.
      put(n >= PER_HOUR ? `held:${o.topic}:${o.sender}:${at.slice(0, 13)}` : o.key, '', 'refused', p.why)
      this.changed()
      return this.byKey(o.key)
    }
    if (!put(o.key, p.to, 'delivered', '').changes) return null
    const m = this.byKey(o.key)!
    try {
      const f = this.on.get(o.topic)
      const note = f ? await f({ ...m, body: (o.body ?? '').slice(0, 2000) }) : 'Nobody is listening.'
      this.db.prepare('UPDATE ic_bus SET note = ? WHERE id = ?').run(note.slice(0, 400), m.id)
    } catch (e) {
      this.log('intelligence bus delivery failed', e)
      this.db.prepare("UPDATE ic_bus SET status = 'failed', note = ? WHERE id = ?").run((e as Error).message.slice(0, 400), m.id)
    }
    this.changed()
    return this.byKey(o.key)
  }
  private byKey(k: string): BusMessage | null { return (this.db.prepare('SELECT id, at, topic, sender, recipient, subject, body, privacy, ref, status, note FROM ic_bus WHERE key = ?').get(k) as BusMessage | undefined) ?? null }
  recent(limit = 60): BusMessage[] { return this.db.prepare('SELECT id, at, topic, sender, recipient, subject, body, privacy, ref, status, note FROM ic_bus ORDER BY id DESC LIMIT ?').all(limit) as BusMessage[] }
  counts(days = 7): CentreDiagnostics['bus']['counts'] {
    const r = this.db.prepare("SELECT topic, sum(status = 'delivered') AS delivered, sum(status = 'refused') AS refused, sum(status = 'failed') AS failed FROM ic_bus WHERE at >= ? GROUP BY topic").all(new Date(+this.now() - days * 86400_000).toISOString()) as { topic: string; delivered: number; refused: number; failed: number }[]
    return policyRows().map((p) => { const x = r.find((y) => y.topic === p.topic); return { ...p, delivered: x?.delivered ?? 0, refused: x?.refused ?? 0, failed: x?.failed ?? 0 } })
  }
  prune(): void { this.db.prepare('DELETE FROM ic_bus WHERE at < ?').run(new Date(+this.now() - 90 * 86400_000).toISOString()) }
  static name(s: string): string { return SYSTEMS[s as System] ?? s }
}
