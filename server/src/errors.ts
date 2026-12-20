// Production error monitoring without a third-party service: errors from the server and from the web app
// are grouped, counted and kept in the database, stripped of anything personal.
import { createHash } from 'node:crypto'
import type { Sql } from './sql'

export const scrub = (s: string): string =>
  s
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '<token>')
    .replace(/\b(?:sk|gsk|tvly|pk|whsec|rk)[-_][\w-]{6,}/gi, '<key>')
    .replace(/([?#])[^\s)"']+/g, '$1…')
    .replace(/(["'`])(?:(?!\1).){40,}\1/g, '$1…$1')

export class ErrorLog {
  constructor(
    private sql: Sql,
    private version: string,
    /** Called the first time a new server error appears. */
    private onNew: (message: string) => void = () => undefined
  ) {}

  async record(source: 'server' | 'web', err: { message: string; stack?: string | null; where?: string | null }): Promise<void> {
    const message = scrub(err.message).slice(0, 500) || 'Unknown error'
    const detail = scrub([err.where, err.stack].filter(Boolean).join('\n')).slice(0, 3000)
    const fp = createHash('sha256').update(`${source}|${message.replace(/\d+/g, '#')}|${detail.split('\n').find((l) => /^\s*at |@/.test(l))?.replace(/:\d+/g, '') ?? ''}`).digest('hex').slice(0, 32)
    const rows = await this.sql.query<{ count: number }>(
      `INSERT INTO jarvis.errors (fingerprint, source, message, detail, version) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (fingerprint) DO UPDATE SET count = jarvis.errors.count + 1, last_seen = now(), version = excluded.version, detail = excluded.detail RETURNING count`,
      [fp, source, message, detail, this.version]
    )
    if (Number(rows[0]?.count) === 1 && source === 'server') this.onNew(message)
    await this.sql.query("DELETE FROM jarvis.errors WHERE last_seen < now() - interval '60 days'")
  }
  async list(): Promise<{ source: string; message: string; detail: string; count: number; version: string; firstSeen: string; lastSeen: string }[]> {
    const rows = await this.sql.query<{ source: string; message: string; detail: string; count: number; version: string; first_seen: Date; last_seen: Date }>('SELECT * FROM jarvis.errors ORDER BY last_seen DESC LIMIT 100')
    return rows.map((r) => ({ source: r.source, message: r.message, detail: r.detail, count: Number(r.count), version: r.version, firstSeen: new Date(r.first_seen).toISOString(), lastSeen: new Date(r.last_seen).toISOString() }))
  }
}
